import test, { type TestContext } from 'node:test';
import { renderMessage, text } from '@fbincon/statusline-core/i18n/messages';
import { ConfigurationService } from '@fbincon/statusline-cli/config/service';
import { setOption } from '@fbincon/statusline-cli/config/operations';
import { AGENT_ROWS, OWNER_FILE, VERSION } from '@fbincon/statusline-cli/integration/model';
import { AGENT_ROW_EVIDENCE_FILE, AGENT_ROW_ROUTE_FILE, agentRowLoaded, beginAgentRowBatch, confirmAgentRowBatch,
    agentRowReady, readAgentRowRoute } from '@fbincon/statusline-cli/integration/agent-row-route';
import { BINDING_FILE } from '@fbincon/statusline-cli/integration/ownership';
import { digest } from '@fbincon/statusline-cli/integration/resources';
import { refreshIntents } from '@fbincon/statusline-cli/recovery/journal';
import { recover } from '@fbincon/statusline-cli/recovery/service';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { assert, doctor, fresh, fs, join, snapshot } from './install-support.js';

const rowsOnly = { native: false, external: false, nativeTiming: false, liveMetrics: false };

test('a new modern installation binds only the row Mod and repeats without rotating its generation', t => {
    const f = fresh(t, [2, 1, 332]);
    const preview = f.install({ ...rowsOnly, dryRun: true });
    assert(preview.changedPaths.includes(join(f.root, AGENT_ROW_ROUTE_FILE)));
    assert(!fs.existsSync(f.root));
    assert.equal(f.agentRows.calls.length, 0);
    assert.equal(f.install(rowsOnly).failed, false);
    const row = readAgentRowRoute(f.root)!;
    assert.equal(row.mode, 'mod');
    assert.equal(f.agentRows.inputs.installationId, row.installationId);
    assert.equal(f.agentRows.listing()[1][0]!.enabled, true);
    assert.equal(f.json('settings.json').subagentStatusLine, undefined);
    assert.equal(f.runtime.calls.length, 0);
    assert.equal(f.host.calls.length, 0);
    const before = snapshot(f.root);
    const diagnostics = doctor(f.context);
    assert.deepEqual(diagnostics.filter(row => row.level === 'ERROR'), []);
    const messages = diagnostics.flatMap(row => typeof row.message === 'string' ? [] : [row.message]);
    assert.deepEqual(messages.find(message => message.key === 'agent_rows.doctor.disk')?.params, { state: text('agent_rows.disk.verified') });
    const unobserved = text('diagnose.status.not_observed');
    assert.deepEqual(messages.find(message => message.key === 'agent_rows.doctor.evidence')?.params, { loaded: unobserved, verified: unobserved });
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(f.install().changed, false);
    assert.deepEqual(snapshot(f.root), before);
});

test('an old callback stays owned and active throughout the standby installation', t => {
    const f = fresh(t, [2, 1, 322]);
    assert.equal(f.install(rowsOnly).failed, false);
    const legacy = f.json('settings.json').subagentStatusLine;
    assert(legacy.command);
    assert.equal(readAgentRowRoute(f.root), null);
    f.context.version = [2, 1, 326];
    assert.equal(f.install().failed, false);
    const staging = readAgentRowRoute(f.root)!;
    assert.equal(staging.mode, 'standby');
    assert.equal(f.agentRows.inputs.installationId, staging.installationId);
    assert.deepEqual(f.json('settings.json').subagentStatusLine, legacy);
    assert.equal(f.install().changed, false);
    assert.equal(readAgentRowRoute(f.root)?.installationId, staging.installationId);
});

function standbyInstallation(t: TestContext, moved?: 'executable' | 'args') {
    const f = fresh(t, [2, 1, 322]);
    if (moved === 'executable') f.context.launch = { ...f.launch, executable: join(f.temporary, 'old-node') };
    else if (moved === 'args') f.context.launch = { ...f.launch, args: [join(f.temporary, 'old-prefix', 'entry.js')] };
    assert.equal(f.install({ ...rowsOnly, subagentRenderer: 'legacy' }).failed, false);
    const old = f.json('settings.json').subagentStatusLine;
    f.context.launch = f.launch;
    f.context.version = [2, 1, 332];
    assert.equal(f.install({ subagentRenderer: 'auto' }).failed, false);
    assert.equal(readAgentRowRoute(f.root)?.mode, 'standby');
    return { ...f, old };
}

test('standby proves ownership after the Node executable or npm entry changes', t => {
    for (const field of ['executable', 'args'] as const)
        for (const action of ['legacy', 'uninstall', 'disabled-refresh'] as const) {
            const f = standbyInstallation(t, field);
            const service = new ConfigurationService({ ...f.context, hostVersion: () => f.context.version }, f.io);
            assert.deepEqual(service.read().subagent_statusline, { enabled: true, installed: true, state: 'standby' });
            const before = f.read(AGENT_ROW_ROUTE_FILE), messages = doctor(f.context).map(row => renderMessage(row.message, 'en'));
            assert(messages.some(message => message.includes('Legacy command owned')));
            assert.equal(f.install().changed, false);
            assert.deepEqual(f.read(AGENT_ROW_ROUTE_FILE), before);
            assert.deepEqual(f.json('settings.json').subagentStatusLine, f.old);
            if (action === 'uninstall') {
                assert.equal(f.uninstall().failed, false);
                assert.equal(f.json('settings.json').subagentStatusLine, undefined);
                continue;
            }
            if (action === 'legacy') assert.equal(f.install({ subagentRenderer: 'legacy' }).failed, false);
            else {
                f.agentRows.enabled(false);
                f.put(BINDING_FILE, { ...f.json(BINDING_FILE), refresh_disabled: [AGENT_ROWS.name] });
                assert.equal(recover(f.context).changed, true);
            }
            const current = f.json('settings.json').subagentStatusLine;
            assert.deepEqual(current, { type: 'command', command: commandFor(f.launch, 'render-subagents') });
            assert.equal(readAgentRowRoute(f.root)?.mode, 'legacy');
        }
});

test('a changed standby callback needs its reviewed digest even if the launch still matches', t => {
    for (const moved of ['args', undefined] as const) {
        const f = standbyInstallation(t, moved), settings = f.json('settings.json');
        const changed = { ...f.old, command: f.old.command + ' ' };
        f.put('settings.json', { ...settings, subagentStatusLine: changed });
        const before = snapshot(f.root);
        assert.throws(() => f.install({ subagentRenderer: 'legacy' }),
            { key: 'errors.install_plan.an_unrelated_subagentstatusline_is_already_configured_choose' });
        assert.deepEqual(snapshot(f.root), before);
        assert.equal(f.uninstall().failed, false);
        assert.deepEqual(f.json('settings.json').subagentStatusLine, changed);
    }
});

test('official settings normalization cannot grant ownership to a foreign callback during uninstall', t => {
    const f = standbyInstallation(t, 'args'), settings = f.json('settings.json');
    f.put('settings.json', { ...settings, subagentStatusLine: { ...f.old, padding: 17 } });
    const run = f.agentRows.run.bind(f.agentRows);
    t.mock.method(f.agentRows, 'run', (...args: Parameters<typeof run>) => {
        const result = run(...args);
        if (args[0][0] === 'uninstall') f.agentRows.set('subagentStatusLine', f.old);
        return result;
    });
    assert.equal(f.uninstall().failed, false);
    assert.deepEqual(f.json('settings.json').subagentStatusLine, f.old);
});

function bindSession(f: ReturnType<typeof fresh>) {
    const route = readAgentRowRoute(f.root)!;
    const settings = f.json('settings.json');
    f.put('settings.json', { ...settings, pluginConfigs: { [AGENT_ROWS.plugin]: { options: f.agentRows.inputs } } });
    const service = new ConfigurationService({ ...f.context, hostVersion: () => f.context.version }, f.io);
    const identity = { session_id: 'fixture', cwd: f.root, installation_id: route.installationId!,
        host_version: f.context.version!.join('.'), backend_version: VERSION };
    assert.equal(agentRowLoaded(f.root, identity), route.mode);
    const batch = beginAgentRowBatch(f.root, identity);
    assert(batch.revision);
    const token = confirmAgentRowBatch(f.root, identity, batch.revision);
    assert(token);
    return { service, identity, token };
}

test('official Mod removal leaves historical verification without a current installed route', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install(rowsOnly).failed, false);
    const { service, identity, token } = bindSession(f);
    assert.equal(agentRowReady(f.root, identity, token), 'mod');
    assert.deepEqual(service.read().subagent_statusline, { enabled: true, installed: true, state: 'mod-verified' });
    setOption(service, 'subagent-statusline', 'off');
    assert.deepEqual(service.read().subagent_statusline, { enabled: false, installed: true, state: 'mod-verified' });
    setOption(service, 'subagent-statusline', 'on');
    f.agentRows.run(['uninstall', AGENT_ROWS.plugin, '--scope', 'user']);
    const settings = f.json('settings.json');
    delete settings.pluginConfigs;
    f.put('settings.json', settings);
    const prior = snapshot(f.root);
    assert.deepEqual(service.read().subagent_statusline, { enabled: true, installed: false, state: 'absent' });
    assert.equal(agentRowLoaded(f.root, identity), 'pass');
    const rows = doctor(f.context);
    assert(rows.some(({ level, message }) => level === 'ERROR' && renderMessage(message, 'en').includes('installation incomplete')));
    const historical = rows.map(row => row.message).find(message => typeof message !== 'string' && message.key === 'agent_rows.doctor.evidence');
    assert(historical && typeof historical !== 'string');
    assert.equal(typeof historical.params.verified, 'string');
    assert.deepEqual(snapshot(f.root), prior);
});

test('private evidence diagnostics identify the mode problem and support a fresh standby proof',
    { skip: process.platform === 'win32' }, t => {
        const f = fresh(t, [2, 1, 322]);
        assert.equal(f.install(rowsOnly).failed, false);
        f.context.version = [2, 1, 332];
        assert.equal(f.install().failed, false);
        const { identity, token } = bindSession(f);
        const path = join(f.root, AGENT_ROW_EVIDENCE_FILE);
        fs.chmodSync(path, 0o644);
        const damaged = f.read(AGENT_ROW_EVIDENCE_FILE), route = snapshot(f.root);
        const reports = doctor(f.context).filter(row => row.level === 'ERROR').map(row => renderMessage(row.message, 'en'));
        assert(reports.some(message => message.includes(path) && message.includes('group or other permissions')));
        assert.throws(() => agentRowReady(f.root, identity, token), /private/u);
        assert.equal(fs.statSync(path).mode & 0o777, 0o644);
        assert.deepEqual(snapshot(f.root), route);
        const quarantine = fs.mkdtempSync(join(f.root, 'quarantine-'));
        fs.renameSync(path, join(quarantine, 'agent-row-evidence.json'));
        assert.equal(agentRowReady(f.root, identity, token), 'pass');
        const freshProof = bindSession(f);
        assert.notEqual(freshProof.token, token);
        assert.equal(agentRowReady(f.root, identity, token), 'standby');
        assert.equal(agentRowReady(f.root, identity, freshProof.token), 'mod');
        assert.equal(fs.statSync(path).mode & 0o777, 0o600);
        assert.deepEqual(fs.readFileSync(join(quarantine, 'agent-row-evidence.json')), damaged);
    });

test('the three callback-gap hosts remove an owned legacy setting and retain lifecycle hooks', t => {
    const f = fresh(t, [2, 1, 322]);
    f.install(rowsOnly);
    for (const patch of [323, 324, 325]) {
        f.context.version = [2, 1, patch];
        assert.equal(f.install().failed, false);
        const settings = f.json('settings.json');
        assert.equal(settings.subagentStatusLine, undefined);
        for (const event of ['SubagentStart', 'SubagentStop']) assert.equal(settings.hooks[event].length, 1);
        const before = snapshot(f.root);
        assert.throws(() => f.install({ subagentRenderer: 'mod' }));
        assert.throws(() => f.install({ subagentRenderer: 'legacy' }));
        assert.deepEqual(snapshot(f.root), before);
    }
    assert.equal(f.agentRows.calls.length, 0);
});

test('explicit Mod installation failure restores a previously selected legacy route', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install({ ...rowsOnly, subagentRenderer: 'legacy' }).failed, false);
    const prior = f.read(AGENT_ROW_ROUTE_FILE);
    const old = f.json('settings.json').subagentStatusLine;
    f.agentRows.refused = 'validate';
    assert.equal(f.install({ subagentRenderer: 'mod' }).failed, true);
    assert.deepEqual(f.read(AGENT_ROW_ROUTE_FILE), prior);
    assert.deepEqual(f.json('settings.json').subagentStatusLine, old);
});

test('auto falls back to legacy only on a host known to execute it', t => {
    for (const [patch, expected] of [[332, 'legacy'], [333, 'builtin']] as const) {
        const f = fresh(t, [2, 1, patch]);
        f.agentRows.refused = 'validate';
        assert.equal(f.install(rowsOnly).failed, true);
        assert.equal(readAgentRowRoute(f.root)?.mode, expected);
        assert.equal(Boolean(f.json('settings.json').subagentStatusLine), expected === 'legacy');
    }
});

test('foreign rendering and an explicit plugin opt-out survive installation and removal', t => {
    const f = fresh(t, [2, 1, 332]);
    const other = { type: 'command', command: '"/elsewhere/claude-statusline" render-subagents' };
    f.put('settings.json', { subagentStatusLine: other });
    assert.equal(f.install(rowsOnly).failed, false);
    assert.deepEqual(f.json('settings.json').subagentStatusLine, other);
    assert.equal(f.agentRows.calls.length, 0);
    assert.throws(() => f.install({ force: true, subagentRenderer: 'mod' }));
    assert.deepEqual(f.json('settings.json').subagentStatusLine, other);
    const disabled = f.json('settings.json');
    delete disabled.subagentStatusLine;
    disabled.enabledPlugins = { [AGENT_ROWS.plugin]: false };
    f.put('settings.json', disabled);
    assert.equal(f.install().failed, false);
    assert.equal(readAgentRowRoute(f.root)?.reason, 'mod-disabled');
    assert.equal(f.agentRows.calls.length, 0);
    assert.equal(f.json('settings.json').enabledPlugins[AGENT_ROWS.plugin], false);
    assert.equal(f.uninstall().failed, false);
    assert.equal(readAgentRowRoute(f.root)?.reason, 'mod-disabled');
    assert.equal(f.json('settings.json').enabledPlugins[AGENT_ROWS.plugin], false);
});

test('uninstall releases only owned agent-row files and remembers a disabled installed Mod', t => {
    const f = fresh(t, [2, 1, 330]);
    assert.equal(f.install(rowsOnly).failed, false);
    f.agentRows.enabled(false);
    const note = f.put(AGENT_ROWS.name + '/mine.txt', Buffer.from('keep'));
    assert.equal(f.uninstall().failed, false);
    assert.equal(fs.readFileSync(note, 'utf8'), 'keep');
    assert.equal(readAgentRowRoute(f.root)?.reason, 'mod-disabled');
    assert.equal(f.agentRows.plugins.length, 0);
    assert.equal(f.agentRows.markets.length, 0);
});

test('a newer row Mod ownership protocol blocks removal without changing the plugin', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install(rowsOnly).failed, false);
    const path = join(AGENT_ROWS.name, OWNER_FILE);
    f.put(path, { ...f.json(path), protocol_version: AGENT_ROWS.protocol + 1 });
    const before = snapshot(f.root);
    assert.equal(f.uninstall().failed, true);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(f.agentRows.listing()[1][0]?.enabled, true);
});

for (const stage of ['disabled', 'temporarily-enabled', 'not-reinstalled', 'previous-cache'] as const)
    test('row refresh recovery restores the disabled preference after ' + stage, t => {
        const f = fresh(t, [2, 1, 332]);
        assert.equal(f.install(rowsOnly).failed, false);
        f.agentRows.enabled(false);
        f.put(BINDING_FILE, { ...f.json(BINDING_FILE), refresh_disabled: [AGENT_ROWS.name] });
        if (stage === 'temporarily-enabled') f.agentRows.enabled(true);
        if (stage === 'not-reinstalled') f.agentRows.run(['uninstall', AGENT_ROWS.plugin, '--scope', 'user']);
        if (stage === 'previous-cache') {
            const path = join(AGENT_ROWS.name, OWNER_FILE), marker = f.json(path);
            const relative = 'hooks/register.ts', bytes = Buffer.from('// previously owned row plugin bytes');
            fs.writeFileSync(join(f.agentRows.plugins[0]!.installPath as string, relative), bytes);
            marker.cache_inventories = [{ mod_version: marker.mod_version,
                files: { ...marker.files, ['plugins/' + AGENT_ROWS.name + '/' + relative]: digest(bytes) } }];
            f.put(path, marker);
        }
        const before = snapshot(f.root);
        assert.equal(recover(f.context, true).changed, false);
        assert.deepEqual(snapshot(f.root), before);
        f.agentRows.calls.length = 0;
        assert.equal(recover(f.context).changed, true);
        assert.deepEqual(refreshIntents(f.root), []);
        assert.equal(readAgentRowRoute(f.root)?.reason, 'mod-disabled');
        assert(f.json('settings.json').subagentStatusLine?.command);
        const removed = stage === 'not-reinstalled' || stage === 'previous-cache';
        assert.equal(f.agentRows.listing()[1][0]?.enabled, removed ? undefined : false);
        assert.equal(f.agentRows.calls.some(call => ['install', 'enable'].includes(call.args[0]!)), false);
        assert.equal(recover(f.context).changed, false);
    });

test('an unrecognized row cache keeps its disabled refresh intent for inspection', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install(rowsOnly).failed, false);
    f.agentRows.enabled(false);
    f.put(BINDING_FILE, { ...f.json(BINDING_FILE), refresh_disabled: [AGENT_ROWS.name] });
    fs.writeFileSync(join(f.agentRows.plugins[0]!.installPath as string, 'hooks/register.ts'), '// not an owned cache');
    const before = snapshot(f.root);
    assert.throws(() => recover(f.context), /cache changed/iu);
    assert.deepEqual(snapshot(f.root), before);
    assert.deepEqual(refreshIntents(f.root), [AGENT_ROWS.name]);
});

test('ordinary install can finish a disabled row refresh with a stored forced renderer', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install({ ...rowsOnly, subagentRenderer: 'mod' }).failed, false);
    f.agentRows.enabled(false);
    f.put(BINDING_FILE, { ...f.json(BINDING_FILE), refresh_disabled: [AGENT_ROWS.name] });
    const result = f.install();
    assert.equal(result.changed, true);
    assert.equal(result.failed, false);
    assert.equal(f.agentRows.listing()[1][0]?.enabled, false);
    assert.equal(readAgentRowRoute(f.root)?.preference, 'mod');
    assert.deepEqual(refreshIntents(f.root), []);
});
