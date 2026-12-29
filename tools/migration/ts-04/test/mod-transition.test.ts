import test from 'node:test';
import { fresh, snapshot, assert, fs, join, NATIVE, RUNTIME, jsonBytes } from './install-support.js';
import { bundledFiles, inventory } from '@fbincon/statusline-cli/integration/resources';
import { prepareModDowngrade } from '@fbincon/statusline-cli/management/mod-transition';
import { configurationBytes, configurationHashes } from '@fbincon/statusline-cli/management/configuration';
import { PACKAGE_NAME, VERSION } from '@fbincon/statusline-core/release';
import { PACKAGE_COMPATIBILITY } from '@fbincon/statusline-core/management/compatibility';
import { AGENT_ROWS } from '@fbincon/statusline-cli/integration/model';
import { AGENT_ROW_ROUTE_FILE } from '@fbincon/statusline-cli/integration/agent-row-paths';
import { deactivateAgentRowRoute, readAgentRowRoute } from '@fbincon/statusline-cli/integration/agent-row-state';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { BINDING_FILE } from '@fbincon/statusline-cli/integration/ownership';
import { EVIDENCE_OPTION } from '@fbincon/statusline-cli/integration/plugin-evidence';
import { owner } from '@fbincon/statusline-cli/integration/mod-ownership';
import { stage } from '@fbincon/statusline-cli/integration/mods';

function target(f: ReturnType<typeof fresh>, withAgentRows = false): string {
    const root=join(f.temporary,'older target');
    const version = withAgentRows ? VERSION : '3.7.0';
    for (const spec of withAgentRows ? [NATIVE, RUNTIME, AGENT_ROWS] : [NATIVE, RUNTIME]) {
        const resources=join(root,'node_modules/@fbincon/statusline-cli/resources',spec.name);
        const files=new Map(bundledFiles(spec).files);files.delete('resource-manifest.json');
        const manifest=JSON.parse(files.get('.claude-plugin/plugin.json')!.toString());
        manifest.version=version;
        if (!withAgentRows && manifest.userConfig) delete manifest.userConfig[EVIDENCE_OPTION];
        files.set('.claude-plugin/plugin.json',jsonBytes(manifest));
        if (spec === AGENT_ROWS) files.set('lib/test-fixture.ts', Buffer.from('export const changed = true;\n'));
        const record=inventory(files,{...spec,protocol:withAgentRows?spec.protocol:spec===NATIVE?21:3},version);files.set('resource-manifest.json',jsonBytes(record));
        for(const [name,bytes] of files){const path=join(resources,name);fs.mkdirSync(join(path,'..'),{recursive:true});fs.writeFileSync(path,bytes);}
    }
    fs.writeFileSync(join(root,'package.json'),JSON.stringify({name:PACKAGE_NAME,version,...(withAgentRows?{statuslineCompatibility:PACKAGE_COMPATIBILITY}:{})}));return root;
}

function sameVersionRuntimeTarget(f: ReturnType<typeof fresh>, matchingCache: boolean): string {
    const root = target(f, true), compatibility = { ...PACKAGE_COMPATIBILITY };
    delete compatibility.runtime_disabled_refresh;
    fs.writeFileSync(join(root, 'package.json'), jsonBytes({
        name: PACKAGE_NAME, version: VERSION, statuslineCompatibility: compatibility,
    }));
    if (!matchingCache) {
        const resources = join(root, 'node_modules/@fbincon/statusline-cli/resources', RUNTIME.name);
        const files = new Map(bundledFiles(RUNTIME).files);
        files.delete('resource-manifest.json');
        const manifest = JSON.parse(files.get('.claude-plugin/plugin.json')!.toString('utf8'));
        delete manifest.userConfig[EVIDENCE_OPTION];
        files.set('.claude-plugin/plugin.json', jsonBytes(manifest));
        fs.writeFileSync(join(resources, '.claude-plugin/plugin.json'), files.get('.claude-plugin/plugin.json')!);
        fs.writeFileSync(join(resources, 'resource-manifest.json'), jsonBytes(inventory(files, RUNTIME, VERSION)));
    }
    return root;
}

function saveRuntimeInventory(f: ReturnType<typeof fresh>): void {
    const [markets, plugins] = f.runtime.listing();
    f.put('plugins/known_marketplaces.json', Object.fromEntries(markets.map(({ name, source, path }) =>
        [String(name), { source: { source, path } }])));
    f.put('plugins/installed_plugins.json', { version: 2, plugins: plugins.length ? { [RUNTIME.plugin]: plugins } : {} });
}

function cacheLegacyRuntime(f: ReturnType<typeof fresh>, root: string): void {
    const prior = owner(f.root, RUNTIME, f.io);
    assert(prior);
    const [target] = stage(f.context, RUNTIME, prior, bundledFiles(RUNTIME, {
        root: join(root, 'node_modules/@fbincon/statusline-cli/resources', RUNTIME.name), version: VERSION,
    }));
    f.runtime.run(['update', RUNTIME.plugin, '--scope', 'user', '--json']);
    stage(f.context, RUNTIME, target, bundledFiles(RUNTIME));
    saveRuntimeInventory(f);
}

test('[install-disabled-runtime-rollback] a same-version target without callback protection cannot reinstall a disabled Runtime',
    t => {
        for (const state of ['different source and cache', 'matching source with stale cache', 'missing registration', 'also host restricted']) {
            const f = fresh(t, [2, 1, 296]);
            assert.equal(f.install({ native: false, nativeTiming: true }).failed, false);
            f.runtime.enabled(false);
            if (state === 'also host restricted') f.runtime.set('disableAllHooks', true);
            const root = sameVersionRuntimeTarget(f, false);
            if (state === 'matching source with stale cache' || state === 'missing registration') {
                const previous = owner(f.root, RUNTIME, f.io);
                assert(previous);
                stage(f.context, RUNTIME, previous, bundledFiles(RUNTIME, {
                    root: join(root, 'node_modules/@fbincon/statusline-cli/resources', RUNTIME.name), version: VERSION,
                }));
            }
            if (state === 'missing registration') f.runtime.plugins = [];
            saveRuntimeInventory(f);
            const expected = configurationHashes(configurationBytes(f.root)), before = snapshot(f.root);
            const paths = ['settings.json', 'plugins/known_marketplaces.json', 'plugins/installed_plugins.json',
                RUNTIME.name + '/.claude-statusline-owner.json'];
            const modes = paths.map(path => fs.statSync(join(f.root, path)).mode);
            const calls = f.runtime.calls.length;
            f.runtime.listing = () => assert.fail('package preview must not launch Claude');
            assert.throws(() => prepareModDowngrade(f.context, root, VERSION, expected, true),
                { code: 'runtime_disabled_refresh' }, state);
            assert.equal(f.runtime.calls.length, calls);
            assert.deepEqual(snapshot(f.root), before);
            assert.deepEqual(paths.map(path => fs.statSync(join(f.root, path)).mode), modes);
        }
    });

test('a disabled Runtime with a matching cache can hand off to a same-version legacy build without enabling it', t => {
    const f = fresh(t, [2, 1, 296]);
    assert.equal(f.install({ native: false, nativeTiming: true }).failed, false);
    f.runtime.enabled(false);
    saveRuntimeInventory(f);
    const root = sameVersionRuntimeTarget(f, true);
    const before = snapshot(f.root), expected = configurationHashes(configurationBytes(f.root));
    let reviewed: string | undefined;
    const list = f.runtime.listing.bind(f.runtime), calls = f.runtime.calls.length;
    f.runtime.listing = () => assert.fail('package preview must not launch Claude');
    assert.deepEqual(prepareModDowngrade(f.context, root, VERSION, expected, true, plan => { reviewed = plan.revision; }), expected);
    assert(reviewed);
    f.runtime.listing = () => {
        const [markets, plugins] = list();
        return [markets, plugins.map(row => ({ ...row, enabled: true }))];
    };
    assert.throws(() => prepareModDowngrade(f.context, root, VERSION, expected, false, undefined, reviewed), { code: 'conflict' });
    assert.equal(f.runtime.calls.length, calls);
    assert.deepEqual(snapshot(f.root), before);
    f.runtime.listing = list;
    assert.deepEqual(prepareModDowngrade(f.context, root, VERSION, expected, false, undefined, reviewed), expected);
    assert.equal(f.runtime.listing()[1][0]?.enabled, false);
    assert(f.runtime.calls.slice(calls).every(call => !['uninstall', 'install', 'update', 'enable'].includes(call.args[0]!)));
    assert.deepEqual(snapshot(f.root), before);
});

test('a legacy handoff cannot reinstall a disabled Runtime whose registration disappears after host verification', t => {
    const f = fresh(t, [2, 1, 296]);
    assert.equal(f.install({ native: false, nativeTiming: true }).failed, false);
    f.runtime.enabled(false);
    const root = sameVersionRuntimeTarget(f, false);
    cacheLegacyRuntime(f, root);

    const expected = configurationHashes(configurationBytes(f.root));
    let reviewed: string | undefined;
    prepareModDowngrade(f.context, root, VERSION, expected, true, plan => { reviewed = plan.revision; });
    assert(reviewed);
    const list = f.runtime.listing.bind(f.runtime), calls = f.runtime.calls.length;
    let reads = 0;
    f.runtime.listing = () => {
        const [markets, plugins] = list();
        return [markets, ++reads === 1 ? plugins : []];
    };
    assert.throws(() => prepareModDowngrade(f.context, root, VERSION, expected, false, undefined, reviewed),
        { code: 'runtime_disabled_refresh' });
    assert(reads >= 2);
    assert(f.runtime.calls.slice(calls).every(call => !['uninstall', 'install', 'update', 'enable'].includes(call.args[0]!)));
    assert.equal(f.runtime.settings().enabledPlugins[RUNTIME.plugin], false);
});

test('a legacy handoff can remove an unused Runtime or refresh it with all hooks restricted', t => {
    for (const state of ['product-disabled', 'host-restricted']) {
        const f = fresh(t, [2, 1, 296]);
        assert.equal(f.install({ native: false, nativeTiming: true }).failed, false);
        if (state === 'product-disabled') {
            f.runtime.enabled(false);
            f.put('claude-statusline-runtime.json', { schema_version: 2, native_timing: false, live_metrics: false });
        } else {
            assert.equal(f.runtime.listing()[1][0]?.enabled, true);
            f.runtime.set('disableAllHooks', true);
        }
        saveRuntimeInventory(f);
        const root = sameVersionRuntimeTarget(f, false);
        const expected = configurationHashes(configurationBytes(f.root)), before = snapshot(f.root), calls = f.runtime.calls.length;
        let reviewed: string | undefined;
        prepareModDowngrade(f.context, root, VERSION, expected, true, plan => { reviewed = plan.revision; });
        assert(reviewed);
        assert.deepEqual(snapshot(f.root), before);
        assert.equal(f.runtime.calls.length, calls);
        prepareModDowngrade(f.context, root, VERSION, expected, false, undefined, reviewed);
        if (state === 'product-disabled') {
            assert.deepEqual(f.runtime.listing(), [[], []]);
            assert(f.runtime.calls.slice(calls).every(call => call.args[0] !== 'install'));
        } else {
            assert.equal(f.runtime.settings().disableAllHooks, true);
            assert.equal(f.runtime.listing()[1][0]?.enabled, false);
            assert.equal(owner(f.root, RUNTIME, f.io)?.suspended, true);
            assert(f.runtime.calls.slice(calls).some(call => call.args[0] === 'install'));
        }
    }
});

test('removing a global host restriction would not restore a separately disabled Runtime after a legacy handoff', t => {
    const f = fresh(t, [2, 1, 296]);
    assert.equal(f.install({ native: false, nativeTiming: true }).failed, false);
    f.runtime.enabled(false);
    f.runtime.set('disableAllHooks', true);
    const root = sameVersionRuntimeTarget(f, false);
    cacheLegacyRuntime(f, root);
    const expected = configurationHashes(configurationBytes(f.root)), calls = f.runtime.calls.length;
    let reviewed: string | undefined;
    prepareModDowngrade(f.context, root, VERSION, expected, true, plan => { reviewed = plan.revision; });
    assert(reviewed);
    prepareModDowngrade(f.context, root, VERSION, expected, false, undefined, reviewed);
    assert.equal(owner(f.root, RUNTIME, f.io)?.suspended, false);
    assert.equal(f.runtime.listing()[1][0]?.enabled, false);
    f.runtime.set('disableAllHooks', false);
    assert(f.runtime.calls.slice(calls).every(call => !['uninstall', 'install', 'update', 'enable'].includes(call.args[0]!)));
    assert.equal(f.runtime.listing()[1][0]?.enabled, false);
});

test('cross-protocol Mod handoff refreshes verified bytes while retaining explicit disablement and preferences',t=>{
    for(const mode of ['enabled','plugin-disabled','opt-out','restricted','disabled-intent']) {
        const f=fresh(t);assert.equal(f.install({native:true}).failed,false);const root=target(f);
        if(mode==='plugin-disabled')f.host.run(['disable',NATIVE.plugin]);
        if(mode==='opt-out')f.put('claude-statusline-native.json',{schema_version:1,native_editor:false});
        if(mode==='restricted')f.host.set('disableAllHooks',true);
        if(mode==='disabled-intent')f.put(BINDING_FILE,{...f.json(BINDING_FILE),refresh_disabled:[NATIVE.name]});
        const before=configurationBytes(f.root),expected=configurationHashes(before), snapshotBefore=snapshot(f.root);
        assert.deepEqual(prepareModDowngrade(f.context,root,'3.7.0',expected,true),expected);assert.deepEqual(snapshot(f.root),snapshotBefore);
        const hashes=prepareModDowngrade(f.context,root,'3.7.0',expected,false);
        assert.deepEqual(hashes,configurationHashes(configurationBytes(f.root)));
        assert.deepEqual(configurationBytes(f.root)['claude-statusline-native.json'],before['claude-statusline-native.json']);
        if(mode==='opt-out')assert.equal(f.host.plugins.length,0);
        else {
            assert.equal(f.json(NATIVE.name+'/.claude-statusline-owner.json').protocol_version,21);
            assert.equal(f.host.plugins[0]!.version,'3.7.0');
            assert.equal(f.host.listing()[1][0]!.enabled,mode==='enabled');
        }
    }
});
test('cross-protocol handoff refuses changed settings and modified owned or target bytes before writing',t=>{
    for(const change of ['configuration','owned','target']) {
        const f=fresh(t);f.install({native:true});const root=target(f),expected=configurationHashes(configurationBytes(f.root));
        if(change==='configuration')f.host.set('env',{CHANGED:'keep'});
        else if(change==='owned')f.put(NATIVE.name+'/plugins/'+NATIVE.name+'/hooks/register.ts',Buffer.from('changed'));
        else fs.appendFileSync(join(root,'node_modules/@fbincon/statusline-cli/resources',NATIVE.name,'hooks/register.ts'),'changed');
        const before=snapshot(f.root);
        assert.throws(()=>prepareModDowngrade(f.context,root,'3.7.0',expected,false));
        assert.deepEqual(snapshot(f.root),before);
    }
});

test('version rollback refreshes both Mod caches through verified reinstall, including unchanged runtime protocol',t=>{
    const f=fresh(t,[2,1,289]);assert.equal(f.install({native:true,nativeTiming:true}).failed,false);
    const root=target(f);prepareModDowngrade(f.context,root,'3.7.0',configurationHashes(configurationBytes(f.root)),false);
    for(const host of [f.host,f.runtime]) {
        assert.equal(host.plugins[0]!.version,'3.7.0');
        assert.equal(host.inputs.backendVersion,'3.7.0');
        assert(host.calls.some(call=>call.args[0]==='uninstall'));
    }
});

test('a legacy plugin handoff preserves owned binding options when the target lacks session evidence support', t => {
    const f = fresh(t);
    assert.equal(f.install({ native: true }).failed, false);
    assert.equal(typeof f.host.inputs[EVIDENCE_OPTION], 'string');
    const foreign = { options: { userOption: 'keep' } }, options = { ...f.host.inputs };
    f.host.set('pluginConfigs', { [NATIVE.plugin]: { options }, foreign });
    const run = f.host.run.bind(f.host);
    f.host.run = (args, values, json) => {
        const result = run(args, values, json);
        if (args[0] === 'install')
            f.host.set('pluginConfigs', { ...f.host.settings().pluginConfigs, [NATIVE.plugin]: { options: { ...f.host.inputs } } });
        return result;
    };
    const before = snapshot(f.root), expected = configurationHashes(configurationBytes(f.root)), root = target(f);
    prepareModDowngrade(f.context, root, '3.7.0', expected, true);
    assert.deepEqual(snapshot(f.root), before);
    const hashes = prepareModDowngrade(f.context, root, '3.7.0', expected, false);
    const { [EVIDENCE_OPTION]: _retired, ...legacyOptions } = options;
    assert.deepEqual(f.host.settings().pluginConfigs, {
        [NATIVE.plugin]: { options: { ...legacyOptions, backendVersion: '3.7.0' } }, foreign,
    });
    assert.deepEqual(hashes, configurationHashes(configurationBytes(f.root)));
});

test('retiring AgentRow verifies its cache, restores the supported legacy command and preserves explicit disablement', t => {
    for (const state of ['mod', 'manually-disabled', 'disabled-intent', 'foreign-callback']) {
        const f = fresh(t, [2, 1, 332]);
        f.put('settings.json', { env: { KEEP: 'yes' }, enabledPlugins: { unrelated: true } });
        assert.equal(f.install({ native: false, nativeTiming: false }).failed, false);
        assert.ok(readAgentRowRoute(f.root)?.installationId);
        if (state === 'manually-disabled') f.agentRows.enabled(false);
        if (state === 'disabled-intent') f.put(BINDING_FILE, { ...f.json(BINDING_FILE), refresh_disabled: [AGENT_ROWS.name] });
        const foreign = { type: 'command', command: 'unrelated-command' };
        if (state === 'foreign-callback') f.agentRows.set('subagentStatusLine', foreign);
        const root = target(f), expected = configurationHashes(configurationBytes(f.root)), before = snapshot(f.root);
        assert.deepEqual(prepareModDowngrade(f.context, root, '3.7.0', expected, true), expected);
        assert.deepEqual(snapshot(f.root), before);
        const hashes = prepareModDowngrade(f.context, root, '3.7.0', expected, false);
        const settings = f.json('settings.json');
        assert.deepEqual(settings.env, { KEEP: 'yes' });
        assert.deepEqual(settings.enabledPlugins, { unrelated: true });
        assert.deepEqual(settings.subagentStatusLine, state === 'foreign-callback' ? foreign :
            { type: 'command', command: commandFor(f.launch, 'render-subagents') });
        assert.deepEqual(f.agentRows.listing(), [[], []]);
        assert(!fs.existsSync(join(f.root, AGENT_ROWS.name)));
        assert.equal(f.json(BINDING_FILE).refresh_disabled, undefined);
        const route = readAgentRowRoute(f.root);
        if (state === 'manually-disabled' || state === 'disabled-intent') {
            assert.equal(route?.reason, 'mod-disabled');
            assert.equal(route?.installationId, null);
            assert.equal(deactivateAgentRowRoute(f.root), null);
        } else assert.equal(route, null);
        assert.deepEqual(prepareModDowngrade(f.context, root, '3.7.0', hashes, false), hashes);
    }
});

test('[package-layout-offline-retirement] downgrade preview reads Claude registries without launching it and verifies the live inventory before removal', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install({ native: false, nativeTiming: false }).failed, false);
    const list = f.agentRows.listing.bind(f.agentRows), [markets, plugins] = list();
    f.put('plugins/known_marketplaces.json', Object.fromEntries(markets.map(market => [
        String(market.name), { source: { source: market.source, path: market.path } },
    ])));
    f.put('plugins/installed_plugins.json', { version: 2, plugins: { [AGENT_ROWS.plugin]: plugins } });
    const settings = join(f.root, 'settings.json'), mode = fs.statSync(settings).mode;
    const before = snapshot(f.root), root = target(f), expected = configurationHashes(configurationBytes(f.root));
    let officialListings = 0;
    f.agentRows.listing = () => {
        officialListings++;
        const [sources, rows] = list();
        return [sources, rows.map(row => ({ ...row, enabled: false }))];
    };
    let reviewedRevision: string | undefined;
    assert.deepEqual(prepareModDowngrade(f.context, root, '3.7.0', expected, true, plan => {
        reviewedRevision = plan.revision;
        assert.equal(plan.changes.host_verified, false);
        assert(plan.changes.files.some(path => path.endsWith('.claude-statusline-owner.json')));
    }), expected);
    assert(reviewedRevision);
    assert.equal(officialListings, 0);
    assert.deepEqual(snapshot(f.root), before);
    assert.throws(() => prepareModDowngrade(f.context, root, '3.7.0', expected, false, undefined, reviewedRevision),
        { code: 'conflict' });
    assert.equal(officialListings, 1);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(fs.statSync(settings).mode, mode);
});

test('an edited AgentRow cache blocks retirement before the route or user configuration changes', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install({ native: false, nativeTiming: false }).failed, false);
    const cache = String(f.agentRows.listing()[1][0]!.installPath);
    fs.appendFileSync(join(cache, 'hooks/hooks.json'), ' ');
    const expected = configurationHashes(configurationBytes(f.root)), before = snapshot(f.root);
    const root = target(f);
    assert.throws(() => prepareModDowngrade(f.context, root, '3.7.0', expected, false), /cache changed/u);
    assert.deepEqual(snapshot(f.root), before);
    assert.ok(expected[AGENT_ROW_ROUTE_FILE]);
});

test('a package without a row registration leaves an unrelated namesake directory alone during downgrade', t => {
    const f = fresh(t);
    f.put(AGENT_ROWS.name + '/unrelated.json', { keep: true });
    const root = target(f), expected = configurationHashes(configurationBytes(f.root)), before = snapshot(f.root);
    assert.deepEqual(prepareModDowngrade(f.context, root, '3.7.0', expected, false), expected);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(f.agentRows.calls.length, 0);
});

test('an equal-version target refreshes an owned AgentRow when its verified resource inventory differs', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install({ native: false, nativeTiming: false }).failed, false);
    const root = target(f, true), expected = configurationHashes(configurationBytes(f.root));
    const calls = f.agentRows.calls.length;
    prepareModDowngrade(f.context, root, VERSION, expected, false);
    assert.ok(f.agentRows.calls.slice(calls).some(call => call.args[0] === 'uninstall'));
    assert.equal(fs.readFileSync(join(String(f.agentRows.listing()[1][0]!.installPath), 'lib/test-fixture.ts'), 'utf8'),
        'export const changed = true;\n');
});
