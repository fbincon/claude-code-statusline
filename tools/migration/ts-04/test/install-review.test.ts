import test from 'node:test';
import { rolePath } from '@fbincon/statusline-cli/config/layout';
import { parseAdministration } from '@fbincon/statusline-cli/integration/arguments';
import { AGENT_ROWS, EXTERNAL, MANAGED_MODS, NATIVE, RUNTIME, SKILL, VERSION } from '@fbincon/statusline-cli/integration/model';
import { agentRowAccess, agentRowLoaded, beginAgentRowBatch, readAgentRowRoute } from '@fbincon/statusline-cli/integration/agent-row-route';
import { readPluginPreferences } from '@fbincon/statusline-cli/integration/plugin-preferences';
import { applySetup, configurationService, inspectSetup } from '@fbincon/statusline-cli/integration/setup-service';
import { PROTOCOL_VERSION, SOURCE_REGISTRY_VERSION } from '@fbincon/statusline-core/contracts/ui';
import { PROTOCOL_VERSION as RUNTIME_PROTOCOL } from '@fbincon/statusline-core/runtime/live/model';
import { ConfigurationProtocol } from '@fbincon/statusline-cli/ui/protocol';
import { RuntimeProtocol } from '@fbincon/statusline-cli/runtime/live/protocol';
import { runtimeContext } from '@fbincon/statusline-cli/runtime/context';
import { currentPluginEvidence } from '@fbincon/statusline-cli/integration/plugin-evidence';
import { inspectPluginReviews } from '@fbincon/statusline-cli/integration/plugin-review';
import { bundledFiles } from '@fbincon/statusline-cli/integration/resources';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { revision } from '@fbincon/statusline-platform/hash';
import { assert, fresh, fs, install, jsonBytes, join, snapshot, uninstall } from './install-support.js';

test('[install-preview-resources] a skill-only repair previews the exact file and backs up its original bytes', t => {
    const f = fresh(t), options = { native: false, external: true };
    assert.equal(install(f.context, options).failed, false);
    const name = 'skills/' + SKILL + '/SKILL.md', path = join(f.root, name);
    const original = fs.readFileSync(path), altered = Buffer.concat([original, Buffer.from('\nmodified skill\n')]);
    fs.writeFileSync(path, altered);
    const before = snapshot(f.root), settings = f.read('settings.json'), calls = f.host.calls.length;
    const preview = install(f.context, { ...options, dryRun: true });
    assert.equal(preview.review.layout, 'current');
    assert.equal(preview.review.migrationAvailable, false);
    assert.deepEqual(preview.review.files, [{ path, owner: 'configuration', change: 'replace' }]);
    assert.deepEqual(preview.review.backupPaths, [path]);
    assert.deepEqual(preview.review.settingsFields, []);
    assert.equal(preview.review.restartRequired, true);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(f.host.calls.length, calls);
    const result = install(f.context, { ...options, expectedRevision: preview.review.revision });
    assert.deepEqual(result.changedPaths, [path]);
    assert.deepEqual(fs.readFileSync(join(result.backupDir!, name + '.before')), altered);
    assert.deepEqual(fs.readFileSync(path), original);
    assert.deepEqual(f.read('settings.json'), settings);
    assert.throws(() => install(f.context, { ...options, expectedRevision: preview.review.revision }),
        (error: unknown) => error instanceof ConfigError && error.key === 'install.review.conflict');
});

test('[install-plugin-opt-out] three host disablements survive removal, reinstall and explicit re-enablement', t => {
    for (const repeatBeforeDetach of [false, true]) {
        const f = fresh(t, [2, 1, 358]), options = { native: true, nativeTiming: true };
        assert.equal(install(f.context, options).failed, false);
        for (const host of f.hosts.values()) {
            assert.equal(host.listing()[1][0]?.enabled, true);
            host.enabled(false);
        }
        if (repeatBeforeDetach)
            assert.equal(install(f.context, options).failed, false);
        const preview = uninstall(f.context, { dryRun: true });
        assert.deepEqual(preview.review.plugins.map(row => row.hostDisabled), [true, true, true]);
        assert.equal(uninstall(f.context, { expectedRevision: preview.review.revision }).failed, false);
        assert([...f.hosts.values()].every(host => host.listing()[1].length === 0));
        assert.deepEqual([...readPluginPreferences(f.context).disabled].sort(), MANAGED_MODS.map(spec => spec.name).sort());
        assert.equal(install(f.context, options).failed, false);
        assert.equal(f.host.listing()[1][0]?.enabled, false);
        assert.equal(f.runtime.listing()[1][0]?.enabled, false);
        assert.equal(f.agentRows.listing()[1].length, 0);
        assert.equal(readAgentRowRoute(f.root)?.reason, 'mod-disabled');
        const enable = parseAdministration('install', ['--enable-host-plugin', 'native', '--enable-host-plugin=runtime',
            '--enable-host-plugin', 'agent-rows']);
        const next = install(f.context, { ...enable, dryRun: true });
        assert.deepEqual(next.review.plugins.map(row => row.hostDisabled), [false, false, false]);
        assert.equal(install(f.context, { ...enable, expectedRevision: next.review.revision }).failed, false);
        for (const host of f.hosts.values()) assert.equal(host.listing()[1][0]?.enabled, true);
        assert.deepEqual([...readPluginPreferences(f.context).disabled], []);
    }
});

test('tool suspension stays separate from the user’s plugin choice', t => {
    const f = fresh(t, [2, 1, 358]);
    assert.equal(install(f.context, { native: true, nativeTiming: true }).failed, false);
    f.context.version = [2, 1, 270];
    const settingsPath = join(f.root, 'settings.json'), markerPath = join(rolePath(f.root, 'native-mod'), '.claude-statusline-owner.json');
    const original = fs.readFileSync(settingsPath), marker = fs.readFileSync(markerPath);
    const preview = install(f.context, { dryRun: true });
    assert(preview.review.files.some(file => file.path === markerPath));
    assert(preview.review.files.some(file => file.path === settingsPath));
    assert(preview.review.backupPaths.includes(markerPath));
    assert(preview.review.backupPaths.includes(settingsPath));
    assert(preview.review.settingsFields.includes('enabledPlugins.' + NATIVE.plugin));
    assert.deepEqual(fs.readFileSync(settingsPath), original);
    assert.deepEqual(fs.readFileSync(markerPath), marker);
    const result = install(f.context, { expectedRevision: preview.review.revision });
    assert.equal(result.failed, false);
    assert.equal(result.pluginStages.find(stage => stage.plugin === NATIVE.plugin)?.state, 'suspended');
    assert.deepEqual([...readPluginPreferences(f.context).disabled], []);
    f.context.version = [2, 1, 358];
    assert.equal(install(f.context).failed, false);
    assert.equal(f.host.listing()[1][0]?.enabled, true);
    assert.equal(f.runtime.listing()[1][0]?.enabled, true);
});

test('source policy participates in the held-lock review without executing a source', t => {
    const f = fresh(t), initial = { native: false, external: false };
    assert.equal(install(f.context, initial).failed, false);
    const path = rolePath(f.root, 'sources'), sentinel = join(f.root, 'source-command-executed');
    const source = {
        id: 'count', name: 'Counter', kind: 'command', revision: 'approved-r1', enabled: true, ttl_seconds: 300,
        scope: { project: f.root, session: null, agent: null },
        settings: { executable: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(sentinel)}, 'ran')`],
            cwd: f.root, input: {}, output: 'json', timeout_ms: 5000 },
    };
    const automatic = { source_id: source.id, enabled: true, review_revision: source.revision, interval_seconds: 60,
        auth_revision: revision([source.id, source.revision]) };
    const registry = { version: SOURCE_REGISTRY_VERSION, sources: [source], bindings: [], automatic: [automatic] };
    fs.writeFileSync(path, jsonBytes(registry), { mode: 0o600 });
    const options = { external: true, liveMetrics: false };
    const preview = install(f.context, { ...options, dryRun: true });
    const observed = preview.review.preferences!;
    assert.equal(observed.automaticRefresh, true);
    assert.equal(observed.liveMetrics, false);
    assert.equal(observed.nativeTiming, false);
    assert.equal(observed.linkedLegacySwitch, true);
    assert.equal(preview.review.plugins.find(plugin => plugin.plugin === RUNTIME.plugin)?.requested, true);
    assert.equal(f.runtime.calls.length, 0);
    const different = jsonBytes({ ...registry, automatic: [{ ...automatic, enabled: false }] });
    const before = snapshot(f.root);
    assert.throws(() => install(f.context, { ...options, expectedRevision: preview.review.revision,
        beforeCommit: () => fs.writeFileSync(path, different) }), (error: unknown) =>
        error instanceof ConfigError && error.key === 'install.review.conflict');
    const after = snapshot(f.root);
    assert.deepEqual(fs.readFileSync(path), different);
    const relative = 'claude-statusline/config/sources.json';
    delete before[relative]; delete after[relative];
    assert.deepEqual(after, before);
    assert.equal(fs.existsSync(sentinel), false);
    assert.equal(fs.existsSync(join(f.root, 'skills', EXTERNAL, 'SKILL.md')), false);
});

test('a host registration failure reports which file and plugin stages did finish', t => {
    const f = fresh(t, [2, 1, 296]);
    f.runtime.refused = 'install';
    const result = install(f.context, { native: false, nativeTiming: true });
    assert.equal(result.failed, true);
    assert(result.changedPaths.includes(rolePath(f.root, 'collection')));
    const runtime = result.pluginStages.find(stage => stage.plugin === RUNTIME.plugin)!;
    assert.equal(runtime.state, 'blocked');
    assert.deepEqual(runtime.completed, ['stage-resources', 'validate', 'register-marketplace']);
    assert.equal(f.runtime.listing()[1].length, 0);
});

test('install preview recognizes the keyed plugin registrations written by Claude Code 2.1.358', t => {
    const f = fresh(t, [2, 1, 358]), options = { native: true, nativeTiming: true };
    assert.equal(install(f.context, options).failed, false);
    f.runtime.enabled(false);
    assert.equal(install(f.context, options).failed, false);
    assert(readPluginPreferences(f.context).disabled.has(RUNTIME.name));

    const installed = Object.fromEntries([...f.hosts.values()].map(host => {
        const row = host.listing()[1][0];
        assert(row, host.spec.plugin);
        return [host.spec.plugin, [{ scope: row.scope, installPath: row.installPath, version: row.version,
            installedAt: '2026-12-29T00:00:00.000Z', lastUpdated: '2026-12-29T00:00:00.000Z', entryDeclarations: [] }]] as const;
    }));
    const markets = Object.fromEntries([...f.hosts.values()].flatMap(host => host.listing()[0].map(row =>
        [host.spec.marketplace, { source: { source: 'directory', path: row.path } }])));
    const marketplacesPath = f.put('plugins/known_marketplaces.json', markets);
    const registry = (plugins: Record<string, unknown>) => f.put('plugins/installed_plugins.json', { version: 2, plugins });
    const registryPath = registry(installed), evidencePath = rolePath(f.root, 'plugin-evidence');
    if (process.platform !== 'win32') for (const path of [registryPath, marketplacesPath]) fs.chmodSync(path, 0o644);
    const inspect = () => {
        const files = [registryPath, marketplacesPath, join(f.root, 'settings.json'), evidencePath];
        const state = () => files.map(path => ({ bytes: fs.readFileSync(path), mode: fs.statSync(path).mode }));
        const calls = () => [...f.hosts.values()].map(host => host.calls.length);
        const before = state(), previousCalls = calls();
        const result = install(f.context, { ...options, dryRun: true }).review;
        assert.deepEqual(state(), before);
        assert.deepEqual(calls(), previousCalls);
        return result;
    };

    for (const plugins of [installed, Object.fromEntries(Object.entries(installed).map(([id, rows]) =>
        [id, rows.map(row => ({ ...row, id }))]))]) {
        registry(plugins);
        const reviewed = inspect();
        for (const spec of MANAGED_MODS) {
            const result = reviewed.plugins.find(plugin => plugin.plugin === spec.plugin)!;
            assert.equal(result.registration, 'present', spec.plugin);
            assert.equal(result.cache, 'current', spec.plugin);
            assert.equal(result.source, 'current', spec.plugin);
            assert.equal(result.hostDisabled, spec === RUNTIME, spec.plugin);
            assert(!result.actions.some(action => ['install', 'update', 'uninstall', 'refresh-marketplace', 'enable'].includes(action)), spec.plugin);
        }
        assert(!reviewed.files.some(file => file.path === evidencePath));
        assert.equal(f.json('settings.json').enabledPlugins[RUNTIME.plugin], false);
        assert.equal(inspect().revision, reviewed.revision);
    }

    const native = installed[NATIVE.plugin]![0]!;
    for (const [label, rows] of [
        ['mismatching inline ID', [{ ...native, id: RUNTIME.plugin }]],
        ['duplicate registration', [native, { ...native, id: NATIVE.plugin }]],
        ['foreign scope', [{ ...native, scope: 'project', projectPath: f.temporary }]],
    ] as const) {
        registry({ ...installed, [NATIVE.plugin]: rows });
        const reviewed = inspect();
        const result = reviewed.plugins.find(plugin => plugin.plugin === NATIVE.plugin)!;
        assert.notEqual(result.registration, 'present', label);
        assert.notEqual(result.cache, 'current', label);
        const runtime = reviewed.plugins.find(plugin => plugin.plugin === RUNTIME.plugin)!;
        assert.equal(runtime.registration, 'present', label);
        assert.equal(runtime.cache, 'current', label);
        assert.equal(runtime.hostDisabled, true, label);
    }
});

test('fresh setup saves the reviewed display in the new layout before connecting Claude', t => {
    const f = fresh(t, [2, 1, 288]);
    const inspected = inspectSetup(f.context);
    assert.equal(inspected.layout, 'current');
    assert.equal(inspected.preview?.review.layout, 'current');
    assert.equal(fs.existsSync(f.root), false);
    const result = applySetup(f.context, inspected, inspected.draft!, false);
    assert.equal(result.error, null);
    assert.equal(result.stage, 'display');
    assert.equal(fs.existsSync(rolePath(f.root, 'display')), true);
    assert.equal(fs.existsSync(join(f.root, 'claude-statusline.json')), false);
    assert.equal(fs.existsSync(join(f.root, 'settings.json')), false);
});

test('setup reviews the running build without blocking independent display saves', t => {
    const f = fresh(t), before = { revision: 'candidate-a', requiresReview: true };
    let selection = before;
    const context = { ...f.context, installationIdentity: () => selection };
    const blocked = inspectSetup(context);
    assert.equal(blocked.canSave, true);
    assert.equal(blocked.canIntegrate, false);
    assert(blocked.checks.some(check => typeof check.message !== 'string' &&
        check.message.key === 'package.reason_install_build_review'));
    assert.equal(applySetup(context, blocked, blocked.draft!, false).stage, 'display');
    selection = { revision: 'candidate-a', requiresReview: false };
    const reviewed = inspectSetup(context);
    assert.equal(reviewed.canIntegrate, true);
    selection = { ...selection, revision: 'candidate-b' };
    const result = applySetup(context, reviewed, reviewed.draft!, true);
    assert.equal(result.stage, 'review');
    assert.equal(typeof result.error === 'object' && result.error?.key, 'setup.conflict');
    assert.equal(fs.existsSync(join(f.root, 'settings.json')), false);
});

test('[install-plugin-evidence] authorized callbacks prove loading and use without changing the reviewed installation', async t => {
    const f = fresh(t, [2, 1, 358]), options = { native: true, nativeTiming: true };
    assert.equal(install(f.context, options).failed, false);
    const hostVersion = '2.1.358';
    const pluginEvidence = (spec: typeof NATIVE) => currentPluginEvidence(f.context, spec, bundledFiles(spec), hostVersion);
    const unobserved = { loadedAt: null, usedAt: null };
    const nativeId = f.host.inputs.installationEvidenceId!, runtimeId = f.runtime.inputs.installationEvidenceId!;
    assert.match(nativeId, /^[a-f0-9-]{36}$/u); assert.match(runtimeId, /^[a-f0-9-]{36}$/u);
    const installed = Object.fromEntries([...f.hosts.values()].map(host => [host.spec.plugin, host.listing()[1]]));
    const markets = Object.fromEntries([...f.hosts.values()].flatMap(host => host.listing()[0].map(row =>
        [host.spec.marketplace, { source: { source: 'directory', path: row.path } }])));
    f.put('plugins/installed_plugins.json', { version: 2, plugins: installed });
    f.put('plugins/known_marketplaces.json', markets);
    const initial = inspectPluginReviews(f.context);
    for (const spec of [NATIVE, RUNTIME]) {
        const found = initial.find(item => item.plugin === spec.plugin)!;
        assert.equal(found.registration, 'present');
        assert.equal(found.cache, 'current');
        assert.equal(found.source, 'current');
        assert.deepEqual(pluginEvidence(spec), unobserved);
    }
    const before = install(f.context, { ...options, dryRun: true }).review.revision;
    const ui = new ConfigurationProtocol(configurationService(f.context));
    const native = (operation: 'read' | 'read_ui_preferences', id?: string) => ui.dispatch({
        protocol_version: PROTOCOL_VERSION, operation, payload: {},
        ...(id ? { plugin_evidence: { id, host_version: hostVersion } } : {}),
    });
    native('read_ui_preferences');
    native('read');
    assert.deepEqual(pluginEvidence(NATIVE), unobserved);
    native('read_ui_preferences', nativeId);
    assert(Number.isSafeInteger(pluginEvidence(NATIVE).loadedAt));
    assert.equal(pluginEvidence(NATIVE).usedAt, null);
    native('read', nativeId);
    assert(Number.isSafeInteger(pluginEvidence(NATIVE).usedAt));

    let now = Date.now();
    const runtime = new RuntimeProtocol({ ...runtimeContext(f.root), nowMs: () => now }, undefined, f.context.launch);
    const observation = (seq: number, kind: 'heartbeat' | 'prompt' | 'request_start', payload: Record<string, unknown>) => ({
        session_id: 'installation-review', epoch: 'observed-runtime', observed_at_ms: now, seq, kind, source: 'native', payload,
        prompt_id: kind === 'heartbeat' ? null : 'used-prompt', agent_id: null, parent_agent_id: null,
        turn_id: kind === 'request_start' ? 'metadata-turn' : null, request_id: kind === 'request_start' ? 'metadata-request' : null,
    });
    const observe = (id: string, row: ReturnType<typeof observation>) => runtime.handle(JSON.stringify({
        protocol_version: RUNTIME_PROTOCOL, operation: 'observe', payload: { observations: [row] },
        plugin_evidence: { id, host_version: hostVersion },
    }));
    const ignored = await observe(nativeId, observation(0, 'heartbeat', { host_version: hostVersion, loaded_at_ms: now }));
    assert.equal(ignored.status, 0);
    assert.deepEqual(pluginEvidence(RUNTIME), unobserved);
    now++;
    const loaded = await observe(runtimeId, observation(1, 'heartbeat', { host_version: hostVersion, loaded_at_ms: now }));
    assert.equal(loaded.status, 0);
    assert.deepEqual(JSON.parse(loaded.stdout).result.plugin_evidence, { loaded: true, used: false });
    assert.equal(pluginEvidence(RUNTIME).usedAt, null);
    now++;
    const metadata = await observe(runtimeId, observation(2, 'request_start', {}));
    assert.equal(metadata.status, 0);
    assert.equal(JSON.parse(metadata.stdout).result.accepted, 1);
    assert.equal(JSON.parse(metadata.stdout).result.plugin_evidence, undefined);
    assert.equal(pluginEvidence(RUNTIME).usedAt, null);
    now++;
    const used = await observe(runtimeId, observation(3, 'prompt', {}));
    assert.equal(used.status, 0);
    assert.deepEqual(JSON.parse(used.stdout).result.plugin_evidence, { loaded: true, used: true });

    const reviewed = install(f.context, { ...options, dryRun: true }).review;
    assert.equal(reviewed.revision, before);
    assert.deepEqual(reviewed.plugins.find(item => item.plugin === NATIVE.plugin)?.usedAt, pluginEvidence(NATIVE).usedAt);
    assert.deepEqual(reviewed.plugins.find(item => item.plugin === RUNTIME.plugin)?.usedAt, pluginEvidence(RUNTIME).usedAt);
    assert.equal(uninstall(f.context).failed, false);
    // The mock host's in-memory registry changes. Discard its stale disk fixtures before installing again.
    fs.unlinkSync(join(f.root, 'plugins/installed_plugins.json'));
    fs.unlinkSync(join(f.root, 'plugins/known_marketplaces.json'));
    assert.equal(install(f.context, options).failed, false);
    assert.notEqual(f.host.inputs.installationEvidenceId, nativeId);
    assert.notEqual(f.runtime.inputs.installationEvidenceId, runtimeId);
    native('read', nativeId);
    assert.deepEqual(pluginEvidence(NATIVE), unobserved);
    now++;
    assert.equal((await observe(runtimeId, observation(4, 'prompt', {}))).status, 0);
    assert.deepEqual(pluginEvidence(RUNTIME), unobserved);
});

test('[install-disabled-refresh-callbacks] an interrupted refresh preserves disablement even when Claude reports the Mods enabled', async t => {
    const f = fresh(t, [2, 1, 358]), hostVersion = '2.1.358';
    assert.equal(install(f.context, { native: true, nativeTiming: true }).failed, false);
    const directory = f.root, binding = rolePath(directory, 'binding'), sourcePath = rolePath(directory, 'sources');
    const originalBinding = fs.readFileSync(binding);
    const settings = f.json('settings.json');
    settings.pluginConfigs = { [AGENT_ROWS.plugin]: { options: f.agentRows.inputs } };
    f.put('settings.json', settings);
    const agentIdentity = { session_id: 'agent-proof', host_version: hostVersion, backend_version: VERSION,
        installation_id: readAgentRowRoute(directory)!.installationId!, cwd: directory };
    assert.equal(agentRowLoaded(directory, agentIdentity), 'mod');
    assert(beginAgentRowBatch(directory, agentIdentity).revision);

    const sentinel = join(directory, 'source-executed');
    const source = {
        id: 'counter', name: 'Counter', kind: 'command', revision: 'approved', enabled: true, ttl_seconds: 300,
        scope: { project: null, session: null, agent: null },
        settings: { executable: process.execPath, args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(sentinel)}, 'ran')`],
            cwd: directory, input: {}, output: 'json', timeout_ms: 5000 },
    };
    const automatic = {
        source_id: source.id, enabled: true, review_revision: source.revision, interval_seconds: 300,
        auth_revision: revision([source.id, source.revision]),
    };
    fs.writeFileSync(sourcePath, jsonBytes({ version: SOURCE_REGISTRY_VERSION, sources: [source], bindings: [], automatic: [automatic] }), { mode: 0o600 });
    // An official install returned before restoring disablement. The durable
    // intent is still present even if its single-operation journal was cleared.
    fs.writeFileSync(binding, jsonBytes({ ...JSON.parse(originalBinding.toString('utf8')),
        refresh_disabled: MANAGED_MODS.map(spec => spec.name) }));
    assert([...f.hosts.values()].every(host => host.listing()[1][0]?.enabled === true));
    const before = snapshot(directory), time = Date.now(), runtime = new RuntimeProtocol(runtimeContext(directory), undefined, f.context.launch);
    const proof = { id: f.runtime.inputs.installationEvidenceId!, host_version: hostVersion };
    const heartbeat = {
        session_id: 'blocked-runtime', epoch: 'runtime-epoch', observed_at_ms: time, seq: 0, kind: 'heartbeat', source: 'native',
        prompt_id: null, agent_id: null, parent_agent_id: null, turn_id: null, request_id: null,
        payload: { host_version: hostVersion, loaded_at_ms: time },
    };
    for (const protocol of [1, 2, RUNTIME_PROTOCOL]) {
        const observed = await runtime.handle(JSON.stringify({
            protocol_version: protocol, operation: 'observe', payload: { observations: [heartbeat] },
            ...(protocol === RUNTIME_PROTOCOL ? { plugin_evidence: proof } : {}),
        }));
        assert.equal(observed.status, 0);
        assert.deepEqual(JSON.parse(observed.stdout).result, {
            backend_version: VERSION, enabled: false, native_timing: true, live_metrics: false, accepted: 0, ignored: 1,
        });
    }
    const lifecycle = await runtime.handle(JSON.stringify({
        protocol_version: RUNTIME_PROTOCOL, operation: 'source_lifecycle', plugin_evidence: proof,
        payload: { session_id: 'blocked-runtime', epoch: 'runtime-epoch', seq: 0, project: directory, host_version: hostVersion, event: 'tick' },
    }));
    assert.equal(lifecycle.status, 0);
    assert.deepEqual(JSON.parse(lifecycle.stdout).result, { backend_version: VERSION, enabled: false, scheduled: 0 });
    assert.equal(fs.existsSync(sentinel), false);
    const ui = new ConfigurationProtocol(configurationService(f.context));
    ui.dispatch({ protocol_version: PROTOCOL_VERSION, operation: 'read', payload: {},
        plugin_evidence: { id: f.host.inputs.installationEvidenceId, host_version: hostVersion } });
    assert.equal(agentRowAccess(directory, agentIdentity, 'loaded'), 'pass');
    assert.equal(agentRowLoaded(directory, agentIdentity), 'pass');
    assert.deepEqual(beginAgentRowBatch(directory, agentIdentity), { mode: 'pass' });
    assert.deepEqual(snapshot(directory), before);

    // A recovered disable remains effective for a session that happened to
    // load during the refresh. An unrelated refresh alone does not stop Runtime.
    fs.writeFileSync(binding, jsonBytes({ ...JSON.parse(originalBinding.toString('utf8')), refresh_disabled: [NATIVE.name] }));
    f.runtime.enabled(false);
    assert.equal(runtime.dispatch({ protocol_version: RUNTIME_PROTOCOL, operation: 'observe', payload: { observations: [heartbeat] } }).enabled, false);
    f.runtime.enabled(true);
    const accepted = runtime.dispatch({ protocol_version: RUNTIME_PROTOCOL, operation: 'observe', payload: { observations: [heartbeat] } });
    assert.equal(accepted.enabled, true);
    assert.equal(accepted.accepted, 1);
});
