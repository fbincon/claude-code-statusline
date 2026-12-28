import test, { type TestContext } from 'node:test';
import { spawnSync, spawn } from 'node:child_process';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fresh, snapshot, assert, fs, join, NATIVE, doctor } from './install-support.js';
import { allowedArtifact, pending, readJournal, refreshIntents, RecoveryRequired } from '@fbincon/statusline-cli/recovery/journal';
import { digest } from '@fbincon/statusline-cli/integration/resources';
import { owner, registered, cacheOwned } from '@fbincon/statusline-cli/integration/mod-ownership';
import { recover } from '@fbincon/statusline-cli/recovery/service';
import { ConfigurationService } from '@fbincon/statusline-cli/config/service';
import { layoutPath } from '@fbincon/statusline-cli/config/layout';
import { setLanguage } from '@fbincon/statusline-cli/config/preferences';
import { UnconfirmedOperation } from '@fbincon/statusline-platform/plugin-host';
import { main } from '@fbincon/statusline-cli/main';
import { AGENT_ROWS } from '@fbincon/statusline-cli/integration/model';
import { AGENT_ROW_ROUTE_FILE, AGENT_ROW_EVIDENCE_FILE } from '@fbincon/statusline-cli/integration/agent-row-paths';
import { BINDING_FILE } from '@fbincon/statusline-cli/integration/ownership';
import { operationPath, pendingPath, readOperation, saveOperation, startOperation } from '@fbincon/statusline-cli/management/store';
import { globalPackageRoot } from '@fbincon/statusline-platform/npm';
const helper = fileURLToPath(new URL('./recovery-child.js', import.meta.url));

test('the AgentRow transaction whitelist matches its exact plugin roots and excludes observations', () => {
    assert(allowedArtifact(AGENT_ROW_ROUTE_FILE));
    assert(!allowedArtifact(AGENT_ROW_EVIDENCE_FILE));
    assert(allowedArtifact(AGENT_ROWS.name + '/plugins/' + AGENT_ROWS.name + '/hooks/register.ts'));
    assert(!allowedArtifact(AGENT_ROWS.name + '/plugins/statusline-native/hooks/register.ts'));
    assert(!allowedArtifact('statusline-native/plugins/' + AGENT_ROWS.name + '/hooks/register.ts'));
});

test('uncertain AgentRow operations reconcile against the owned row plugin without a second install', t => {
    for (const applied of [true, false]) {
        const f = fresh(t, [2, 1, 332]);
        const run = f.agentRows.run.bind(f.agentRows);
        f.agentRows.run = (args, values, json) => {
            if (args[0] !== 'install') return run(args, values, json);
            if (applied) run(args, values, json);
            throw new UnconfirmedOperation('Interrupted test install');
        };
        assert.equal(f.install({ native: false, nativeTiming: false }).failed, true);
        const journal = readJournal(f.root, pending(f.root)[0]!);
        assert.equal(journal.kind === 'official' && journal.spec, AGENT_ROWS.name);
        f.agentRows.run = run;
        const before = snapshot(f.root), entry = { id: journal.id, kind: 'official', outcome: applied ? 'confirmed' : 'not-applied' };
        assert.deepEqual(recover(f.context, true), { changed: false, transactions: [entry] });
        assert.deepEqual(snapshot(f.root), before);
        assert.deepEqual(recover(f.context), { changed: true, transactions: [entry] });
        assert.deepEqual(pending(f.root), []);
        assert.equal(f.agentRows.calls.filter(call => call.args[0] === 'install').length, Number(applied));
        assert.equal(f.install({ native: false, nativeTiming: false }).failed, false);
    }
});

function startRowHandoff(directory: string, prefix: string, root: string, entry: string) {
    const operation = startOperation(directory, prefix, '3.7.0', 'https://registry.npmjs.org/',
        { prefix, root, entry, version: '3.16.5', integrity: null, registry: null }, 'rollback');
    operation.integrated = true;
    operation.stage = 'integrating';
    saveOperation(operation);
    return operation;
}

test('ordinary recovery leaves a package handoff to its verified target while the original CLI is missing', t => {
    const f = fresh(t, [2, 1, 332]), requestedPrefix = join(f.temporary, 'installed');
    fs.mkdirSync(requestedPrefix);
    // The package manager stores the canonical npm prefix, even under an aliased temp directory.
    const prefix = fs.realpathSync.native(requestedPrefix);
    const root = globalPackageRoot(prefix), entry = join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    const alias = join(f.temporary, 'selected-prefix');
    fs.symlinkSync(prefix, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const selectedEntry = join(globalPackageRoot(alias), 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    f.put(BINDING_FILE, { owner: 'claude-code-statusline', schema_version: 1, backend_version: '3.16.5',
        launch: { executable: process.execPath, args: [selectedEntry] }, refresh_disabled: [AGENT_ROWS.name] });
    startRowHandoff(f.root, prefix, root, entry);
    const marker = pendingPath(prefix), originalMarker = fs.readFileSync(marker), originalMode = fs.lstatSync(marker).mode;
    const before = snapshot(f.root);
    for (const dryRun of [true, false]) {
        assert.deepEqual(recover(f.context, dryRun), { changed: false,
            transactions: [{ id: AGENT_ROWS.name, kind: 'plugin-refresh', outcome: 'recover --package', packagePrefix: prefix }] });
        assert.deepEqual(snapshot(f.root), before);
        assert.deepEqual(fs.readFileSync(marker), originalMarker);
        assert.equal(fs.lstatSync(marker).mode, originalMode);
    }
    assert.deepEqual(refreshIntents(f.root), [AGENT_ROWS.name]);
    assert.equal(fs.existsSync(entry), false);
});

function aliasedHandoff(t: TestContext, lexicalRecord = false) {
    const f = fresh(t, [2, 1, 332]);
    const temporary = fs.realpathSync.native(f.temporary), prefix = join(temporary, 'installed');
    fs.mkdirSync(prefix);
    const root = globalPackageRoot(prefix), entry = join(root, 'node_modules/@fbincon/statusline-cli/dist/src/entry.js');
    const binding = f.put(BINDING_FILE, { owner: 'claude-code-statusline', schema_version: 1, backend_version: '3.16.5',
        launch: { executable: process.execPath, args: [entry] }, refresh_disabled: [AGENT_ROWS.name] });
    const canonical = fs.realpathSync.native(f.root), leaf = join(temporary, 'config-link');
    const parent = join(temporary, 'parent-link'), alternateParent = join(temporary, 'other-parent-link');
    const linkType: 'junction' | 'dir' = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(canonical, leaf, linkType);
    fs.symlinkSync(temporary, parent, linkType);
    fs.symlinkSync(temporary, alternateParent, linkType);
    const ancestor = join(parent, basename(canonical)), alternate = join(alternateParent, basename(canonical));
    const operation = startRowHandoff(lexicalRecord ? ancestor : canonical, prefix, root, entry);
    const marker = pendingPath(prefix), journal = operationPath(operation);
    const evidence = () => [binding, marker, journal].map(path => [fs.readFileSync(path), fs.lstatSync(path).mode]);
    async function cli(directory: string, dryRun: boolean) {
        let output = '', error = '';
        const code = await main(['--language', 'en', 'recover', '--config-dir', directory, ...(dryRun ? ['--dry-run'] : [])], {
            launch: f.launch, hostVersion: () => [2, 1, 332], installation: { io: f.io, host: f.context.host },
            stdout: text => { output += text; }, stderr: text => { error += text; },
        });
        assert.equal(f.agentRows.calls.length, 0, 'Recover must leave plugin execution to the verified package');
        assert.equal(fs.existsSync(entry), false);
        return { code, output, error };
    }
    return { prefix, canonical, leaf, ancestor, alternate, operation, marker, journal, linkType, evidence, cli };
}

test('ordinary CLI recovery recognizes a canonical package handoff through the selected directory alias', async t => {
    const f = aliasedHandoff(t), original = f.evidence();
    for (const [name, directory] of [['canonical', f.canonical], ['leaf link', f.leaf], ['ancestor link', f.ancestor]] as const) {
        for (const dryRun of [true, false]) {
            const { code, output, error } = await f.cli(directory, dryRun);
            assert.equal(code, 0, name + ' ' + error);
            assert.match(output, /recover --package/u);
            assert.equal(error, '');
            assert.deepEqual(f.evidence(), original);
        }
    }
    assert.throws(() => readOperation(f.ancestor, f.prefix), { code: 'journal' });
    assert.throws(() => readOperation(f.ancestor, f.prefix, f.operation.id), { code: 'journal' });
});

test('ordinary CLI recovery keeps the exact selected spelling of a legacy handoff', async t => {
    const f = aliasedHandoff(t, true), original = f.evidence();
    for (const dryRun of [true, false]) {
        const { code, output, error } = await f.cli(f.ancestor, dryRun);
        assert.equal(code, 0, error);
        assert.match(output, /recover --package/u);
        assert.equal(error, '');
        assert.deepEqual(f.evidence(), original);
        const other = await f.cli(f.alternate, dryRun);
        assert.equal(other.code, 2);
        assert.equal(other.output, '');
        assert.match(other.error, /journal/u);
        assert.deepEqual(f.evidence(), original);
    }
});

test('ordinary CLI recovery rejects invalid handoff evidence at a selected alias', async t => {
    const f = aliasedHandoff(t);
    const marker = JSON.parse(fs.readFileSync(f.marker, 'utf8'));
    const cases = [
        { name: 'foreign owner', marker: { ...marker, owner: 'other-product' } },
        { name: 'foreign prefix', marker: { ...marker, prefix: f.prefix + '-foreign' } },
        { name: 'foreign directory', marker: { ...marker, configDir: f.canonical + '-foreign' } },
        { name: 'unselected alias', marker: { ...marker, configDir: f.alternate }, operation: { ...f.operation, configDir: f.alternate } },
        { name: 'mismatched config spelling', operation: { ...f.operation, configDir: f.ancestor } },
        { name: 'mismatched operation prefix', operation: { ...f.operation, prefix: f.prefix + '-foreign' } },
        { name: 'corrupted marker', marker: '{', reason: /JSON/u },
        { name: 'corrupted operation', operation: '{' },
    ];
    async function rejects(name: string, reason = /journal/u) {
        const before = f.evidence();
        for (const dryRun of [true, false]) {
            const { code, output, error } = await f.cli(f.ancestor, dryRun);
            assert.equal(code, 2, name);
            assert.equal(output, '', name);
            assert.match(error, reason, name);
            assert.deepEqual(f.evidence(), before, name);
        }
    }
    const write = (path: string, value: unknown) => fs.writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value) + '\n');
    for (const scenario of cases) {
        write(f.marker, scenario.marker ?? marker);
        write(f.journal, scenario.operation ?? f.operation);
        await rejects(scenario.name, scenario.reason);
    }
    write(f.marker, marker);
    write(f.journal, f.operation);
    if (process.platform !== 'win32') {
        fs.chmodSync(f.marker, 0o644);
        await rejects('non-private marker', /non-private/u);
        fs.chmodSync(f.marker, 0o600);
        fs.chmodSync(f.journal, 0o644);
        await rejects('non-private operation');
        fs.chmodSync(f.journal, 0o600);
    }
    const directory = dirname(f.journal), moved = directory + '-moved';
    fs.renameSync(directory, moved);
    fs.symlinkSync(moved, directory, f.linkType);
    await rejects('linked transaction directory', /symbolic link|reparse/u);
    assert(fs.lstatSync(directory).isSymbolicLink());
});

test('mixed refresh intents preserve explicit disablement and the installed binding when recovery runs from another copy', t => {
    const f = fresh(t, [2, 1, 332]);
    assert.equal(f.install({ native: true, subagentRenderer: 'mod' }).failed, false);
    f.host.enabled(false);
    f.agentRows.enabled(false);
    f.put(BINDING_FILE, { ...f.json(BINDING_FILE), refresh_disabled: [NATIVE.name, AGENT_ROWS.name] });
    const context = { ...f.context, launch: { executable: process.execPath, args: [join(f.temporary, 'recovery-runner', 'entry.js')] } };
    const before = snapshot(f.root);
    assert.equal(recover(context, true).transactions.length, 2);
    assert.deepEqual(snapshot(f.root), before);
    assert.equal(recover(context).transactions.length, 2);
    assert.deepEqual(refreshIntents(f.root), []);
    assert.deepEqual(f.json(BINDING_FILE).launch, f.launch);
    assert.equal(f.host.listing()[1][0]!.enabled, false);
    assert.equal(f.agentRows.listing()[1][0]!.enabled, false);
    assert.equal(f.json(AGENT_ROW_ROUTE_FILE).preference, 'mod');
});
test('canonical cache identity never conceals a link inside the configuration tree', t => {
    const f = fresh(t); f.install({ native: true, nativeTiming: false });
    const row = f.host.plugins[0]!, path = String(row.installPath), moved = path + '-original';
    fs.renameSync(path, moved); fs.symlinkSync(moved, path, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => cacheOwned(f.root, NATIVE, row, owner(f.root, NATIVE, f.io)!, f.io), /symbolic link|reparse/u);
});
test('concurrent explicit recoveries serialize and the second reports already recovered', async t => {
    const f = fresh(t); initialize(f); crash(f.root, 'applied:0');
    const run = () => new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, [...f.launch.args, 'recover', '--config-dir', f.root], { env: { ...process.env, PATH: '' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let error = ''; child.stderr.on('data', chunk => { error += chunk; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Recovery wait exceeded bound')); }, 10000);
        child.on('error', failure => { clearTimeout(timer); reject(failure); }); child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(error)); });
    });
    await Promise.all([run(), run()]); assert.equal(pending(f.root).length, 0); assert.equal(f.json('settings.json').original, 'unchanged');
});
test('official registration and recovery compare canonical directory identities', t => {
    const f = fresh(t); f.install({ native: true, nativeTiming: false });
    const alias = join(f.temporary, 'market-alias'); fs.symlinkSync(join(f.root, NATIVE.name), alias, process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(registered(f.root, NATIVE, [{ name: NATIVE.marketplace, source: 'directory', path: alias }], f.host.listing()[1], owner(f.root, NATIVE, f.io))[0], true);
    const parent = join(f.temporary, 'parent-alias'); fs.symlinkSync(f.temporary, parent, process.platform === 'win32' ? 'junction' : 'dir');
    const aliasRoot = join(parent, f.root.slice(f.temporary.length + 1)); const before = snapshot(f.root);
    crash(aliasRoot, 'applied:0'); recover(f.context); assert.deepEqual(snapshot(f.root), before);
});
test('an explicitly selected configuration-directory link resolves before ownership checks', async t => {
    const f = fresh(t); f.put('settings.json', { env: { KEEP: 'yes' } });
    const alias = join(f.temporary, 'selected-config'); fs.symlinkSync(f.root, alias, process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(await main(['install', '--config-dir', alias, '--no-native-editor', '--no-native-timing'], { launch: f.launch, hostVersion: () => null, stdout: () => {} }), 0);
    assert.equal(f.json('settings.json').env.KEEP, 'yes'); assert.ok(fs.readFileSync(layoutPath(f.root, 'statusline_runtime/installation.json')));
});
function crash(root: string, point: string, action = 'files') {
    const result = spawnSync(process.execPath, [helper, root, point, action], { env: { ...process.env, PATH: '' }, timeout: 15000, windowsHide: true });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0, result.stderr.toString());
    assert.equal(pending(root).length, 1, result.stderr.toString());
}
function initialize(f: ReturnType<typeof fresh>) { f.put('settings.json', Buffer.from('{"original":"unchanged"}\n')); f.put('claude-statusline-features.json', Buffer.from('{"schema_version":1,"experimental_slash_tui":true}\n')); }
for (const point of ['prepared', 'before-write:0', 'applied:0', 'before-write:1', 'applied:1', 'committed'])
    test('hard-killed file transaction recovers at ' + point, t => {
        const f = fresh(t);
        initialize(f);
        const before = snapshot(f.root);
        crash(f.root, point);
        const journal = readJournal(f.root, pending(f.root)[0]!);
        assert.equal(journal.kind, 'files');
        const backups = snapshot(join(f.root, 'backups'));
        const interrupted = snapshot(f.root);
        const preview = recover(f.context, true);
        assert.equal(preview.changed, false);
        assert.deepEqual(snapshot(f.root), interrupted);
        const result = recover(f.context);
        assert.equal(result.transactions[0]!.outcome, point === 'committed' ? 'committed' : 'rollback');
        assert.equal(pending(f.root).length, 0);
        assert.deepEqual(snapshot(join(f.root, 'backups')), backups);
        if (point !== 'committed')
            assert.deepEqual(snapshot(f.root), before);
        else
            assert.equal(f.json('settings.json').changed, true);
        assert.deepEqual(recover(f.context), { changed: false, transactions: [] });
    });
test('recovery removes files that were originally absent and retains immutable absence records', t => { const f = fresh(t); crash(f.root, 'applied:1'); recover(f.context); assert.equal(fs.existsSync(join(f.root, 'settings.json')), false); assert.equal(fs.existsSync(join(f.root, 'claude-statusline-features.json')), false); assert.ok(fs.readdirSync(join(f.root, 'backups/statusline')).length); });
test('new configuration, language and installation writes are blocked until explicit recovery', async (t) => {
    const f = fresh(t);
    f.install({ native: false, nativeTiming: false });
    const service = new ConfigurationService({ configDir: f.root, launch: f.launch, hostVersion: () => null }, f.io), draft = service.read();
    crash(f.root, 'prepared');
    const before = snapshot(f.root);
    assert.throws(() => service.apply({ display: draft.display, host: draft.host }), RecoveryRequired);
    assert.throws(() => setLanguage(f.root, 'ja'), RecoveryRequired);
    assert.throws(() => f.install(), RecoveryRequired);
    assert.ok(doctor(f.context).some(row => row.level === 'ERROR' && typeof row.message !== 'string' && row.message.key === 'recovery.pending'));
    assert.deepEqual(snapshot(f.root), before);
    let output = '';
    assert.equal(await main(['recover', '--config-dir', f.root, '--dry-run'], { launch: f.launch, hostVersion: () => null, stdout: value => { output += value; } }), 0);
    assert.ok(output.includes('Recovery preview'));
    assert.equal(pending(f.root).length, 1);
    assert.equal(await main(['recover', '--config-dir', f.root], { launch: f.launch, hostVersion: () => null, stdout: () => { } }), 0);
    assert.equal(pending(f.root).length, 0);
});
test('foreign post-crash changes block all restoration before any file is touched', t => { const f = fresh(t); initialize(f); crash(f.root, 'applied:1'); const first = f.read('settings.json'); f.put('claude-statusline-features.json', Buffer.from('foreign edit')); const before = snapshot(f.root); assert.throws(() => recover(f.context), /conflict/u); assert.deepEqual(snapshot(f.root), before); assert.deepEqual(f.read('settings.json'), first); });
test('damaged immutable backup cannot authorize a restoration', t => { const f = fresh(t); initialize(f); crash(f.root, 'applied:1'); const journal = readJournal(f.root, pending(f.root)[0]!); assert.equal(journal.kind, 'files'); if (journal.kind !== 'files')
    return; fs.writeFileSync(join(f.root, journal.entries[1]!.snapshot!), 'tampered'); const before = snapshot(f.root); assert.throws(() => recover(f.context), /Backup hash mismatch/u); assert.deepEqual(snapshot(f.root), before); });
test('future, duplicate and path-escaping journals are refused without mutation', t => { const f = fresh(t); initialize(f); crash(f.root, 'applied:1'); const path = pending(f.root)[0]!, original = fs.readFileSync(path, 'utf8'), journal = JSON.parse(original); for (const raw of [original.replace('"schema_version": 1', '"schema_version": 2'), original.replace('"schema_version": 1', '"schema_version": 1, "schema_version": 1'), JSON.stringify({ ...journal, entries: [{ ...journal.entries[0], path: '../settings.json' }] }), JSON.stringify({ ...journal, entries: [{ ...journal.entries[0], snapshot: journal.backup + '/../settings.json.before' }] })]) {
    fs.writeFileSync(path, raw);
    const before = snapshot(f.root);
    assert.throws(() => recover(f.context));
    assert.deepEqual(snapshot(f.root), before);
} });
test('linked recovery snapshots and reparse targets are never followed', t => { const f = fresh(t); initialize(f); crash(f.root, 'applied:1'); const journal = readJournal(f.root, pending(f.root)[0]!); if (journal.kind !== 'files')
    assert.fail(); const backup = join(f.root, journal.entries[0]!.snapshot!); fs.unlinkSync(backup); const foreign = join(f.temporary, 'foreign'); fs.mkdirSync(foreign); fs.symlinkSync(foreign, backup, process.platform === 'win32' ? 'junction' : 'dir'); assert.throws(() => recover(f.context)); assert.equal(fs.readdirSync(foreign).length, 0); });
test('a second kill during rollback is idempotently recoverable', t => { const f = fresh(t); initialize(f); const before = snapshot(f.root); crash(f.root, 'applied:1'); crash(f.root, 'restored:1', 'recover'); recover(f.context); assert.deepEqual(snapshot(f.root), before); });
test('a live transaction owner is reported without taking over its locks', async (t) => {
    const f = fresh(t);
    initialize(f);
    const child = spawn(process.execPath, [helper, f.root, 'prepared', 'hold'], { windowsHide: true, stdio: 'ignore' });
    try {
        const end = Date.now() + 8000;
        while (!fs.existsSync(join(f.temporary, 'held')) && Date.now() < end)
            await new Promise(resolve => setTimeout(resolve, 20));
        assert.ok(fs.existsSync(join(f.temporary, 'held')));
        assert.throws(() => recover(f.context, true), /still running/u);
    }
    finally {
        child.kill('SIGKILL');
        await new Promise(resolve => child.once('exit', resolve));
    }
    recover(f.context);
    assert.equal(pending(f.root).length, 0);
});
test('recovery preserves original private modes and refuses later permission changes', { skip: process.platform === 'win32' }, t => { const f = fresh(t); initialize(f); fs.chmodSync(join(f.root, 'settings.json'), 0o640); crash(f.root, 'applied:1'); recover(f.context); assert.equal(fs.statSync(join(f.root, 'settings.json')).mode & 0o777, 0o640); crash(f.root, 'applied:1'); fs.chmodSync(join(f.root, 'settings.json'), 0o777); assert.throws(() => recover(f.context), /permissions changed/u); });
test('interrupted Mod staging recovers only that phase and can be installed again', t => { const f = fresh(t); crash(f.root, 'applied:3', 'mod-stage'); assert.ok(f.read('settings.json')); recover(f.context); assert.equal(fs.existsSync(join(f.root, NATIVE.name)), false); assert.equal(f.install({ native: true, nativeTiming: false }).failed, false); });
for (const applied of [false, true])
    test('uncertain official install is reconciled from inventory with applied=' + applied, t => {
        const f = fresh(t), run = f.host.run.bind(f.host);
        let failed = false;
        f.host.run = (args, values, json) => { if (!failed && args[0] === 'install') {
            failed = true;
            if (applied)
                run(args, values, json);
            throw new UnconfirmedOperation('lost host reply');
        } return run(args, values, json); };
        const result = f.install({ native: true, nativeTiming: false });
        assert.equal(result.failed, true);
        assert.ok(f.read('settings.json'));
        assert.equal(pending(f.root).length, 1);
        const count = f.host.calls.filter(call => call.args[0] === 'install').length;
        assert.throws(() => f.install(), RecoveryRequired);
        const preview = recover(f.context, true);
        assert.equal(preview.transactions[0]!.outcome, applied ? 'confirmed' : 'not-applied');
        assert.equal(pending(f.root).length, 1);
        recover(f.context);
        assert.equal(f.host.calls.filter(call => call.args[0] === 'install').length, count);
        assert.equal(f.install().failed, false);
    });
test('hard kill after official mutation is reconciled without replaying the write', t => { const f = fresh(t); crash(f.root, 'official-returned', 'official'); Object.assign(f.host, JSON.parse(fs.readFileSync(join(f.temporary, 'host-receipt.json'), 'utf8'))); const result = recover(f.context); assert.equal(result.transactions[0]!.outcome, 'confirmed'); assert.equal(f.host.calls.filter(call => call.args[0] === 'install').length, 0); });
test('ambiguous official changes remain blocked for inspection', t => { const f = fresh(t), run = f.host.run.bind(f.host); f.host.run = (args, values, json) => { const result = run(args, values, json); if (args[0] === 'install') {
    f.host.inputs.backendExecutable = 'foreign';
    throw new UnconfirmedOperation('lost reply');
} return result; }; f.install({ native: true, nativeTiming: false }); const before = snapshot(f.root); assert.throws(() => recover(f.context), /ambiguous/u); assert.deepEqual(snapshot(f.root), before); });
for (const [point, action] of [['official-returned', 'refresh-uninstall'], ['cleared', 'refresh-uninstall'], ['official-returned', 'refresh-install']])
    test('disabled plugin survives a hard kill at ' + action + '/' + point, t => {
        const f = fresh(t);
        f.install({ native: true, nativeTiming: false });
        f.host.enabled(false);
        const markerPath = NATIVE.name + '/.claude-statusline-owner.json', marker = f.json(markerPath), name = 'plugins/' + NATIVE.name + '/hooks/register.ts', raw = Buffer.from('// historical owned resource\n');
        f.put(NATIVE.name + '/' + name, raw);
        fs.writeFileSync(join(f.host.plugins[0]!.installPath as string, 'hooks/register.ts'), raw);
        marker.files[name] = digest(raw);
        f.put(markerPath, marker);
        const receipt = join(f.temporary, 'host-receipt.json');
        fs.writeFileSync(receipt, JSON.stringify({ markets: f.host.markets, plugins: f.host.plugins, inputs: f.host.inputs }));
        const killed = spawnSync(process.execPath, [helper, f.root, point!, action!], { env: { ...process.env, PATH: '' }, timeout: 15000, windowsHide: true });
        assert.equal(killed.error, undefined);
        assert.notEqual(killed.status, 0, killed.stderr.toString());
        assert.deepEqual(refreshIntents(f.root), [NATIVE.name]);
        Object.assign(f.host, JSON.parse(fs.readFileSync(receipt, 'utf8')));
        assert.throws(() => setLanguage(f.root, 'ja'), RecoveryRequired);
        const preview = recover(f.context, true);
        assert.ok(preview.transactions.some(row => row.outcome === 'restore-disabled'));
        recover(f.context);
        assert.equal(f.host.listing()[1][0]!.enabled, false);
        assert.deepEqual(refreshIntents(f.root), []);
        assert.equal(pending(f.root).length, 0);
    });
