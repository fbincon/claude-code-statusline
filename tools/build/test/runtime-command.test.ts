import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { ChildProcess } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { runtimeCommand } from '@fbincon/statusline-cli/runtime/command';
import { runtimeContext } from '@fbincon/statusline-cli/runtime/context';
import { repoRoot } from '../../migration/ts-03/common.js';
import { bundleRuntimeCommand, bundleSourceLifecycle } from '../render-command.js';

function request(version: number, operation: string, payload: unknown): string {
    return JSON.stringify({ protocol_version: version, operation, payload });
}

const heartbeat = {
    session_id: 'session', epoch: 'epoch', seq: 0, observed_at_ms: 1000, kind: 'heartbeat', source: 'native',
    prompt_id: null, turn_id: null, agent_id: null, parent_agent_id: null, request_id: null,
    payload: { host_version: '2.1.358', loaded_at_ms: 1000 },
};
const read = { session_id: 'session', prompt_id: null };
const lifecycle = { session_id: 'session', epoch: 'epoch', seq: 0, host_version: '2.1.358', event: 'end' };
const preferences = JSON.stringify({ schema_version: 2, native_timing: true, live_metrics: true });

async function invoke(command: typeof runtimeCommand, directory: string, input: string, outputError?: Error) {
    let stdout = '', stderr = '';
    const runtime = {
        ...runtimeContext(directory, {}), nowMs: () => 2000,
        sample: () => ({ wall_ns: 2000000000n, boot_ns: 2000000000n, boot_id: 'fixture' }),
    };
    const status = await command({ runtime, stdin: () => input }, text => {
        if (outputError) throw outputError;
        stdout += text;
    }, text => { stderr += text; }, directory);
    return { status, stdout, stderr };
}

test('packed runtime keeps ordinary protocol calls, lazy failures and source worker dispatch', async t => {
    const scratch = mkdtempSync(join(repoRoot, 'dist', 'runtime bundle 中文 '));
    t.after(() => { removeTree(scratch); assert(!existsSync(scratch)); });
    const original = join(repoRoot, 'packages/cli'), installed = join(scratch, 'node_modules/@fbincon/statusline-cli');
    const stage = join(installed, 'dist/src');
    mkdirSync(join(installed, 'dist'), { recursive: true });
    copyFileSync(join(original, 'package.json'), join(installed, 'package.json'));
    cpSync(join(original, 'dist/src'), stage, { recursive: true });
    const runtimeTarget = join(stage, 'runtime'), sourceTarget = join(stage, 'sources');
    const file = join(runtimeTarget, 'command.js'), lazy = join(sourceTarget, 'lifecycle.js');
    await bundleRuntimeCommand(repoRoot, runtimeTarget);
    const bytes = readFileSync(file), map = readFileSync(file + '.map'), code = bytes.toString('utf8');
    assert(!bytes.includes(resolve(repoRoot)) && !map.includes(resolve(repoRoot)));
    assert.doesNotMatch(code, /\/(?:generated-locales|generated-catalog|catalog-data)\.js/u);
    assert.doesNotMatch(code, /\/(?:sources\/service|config\/service|config\/display)\.js/u);
    assert.match(code, /from "@fbincon\/statusline-core\/release"/u);
    for (const path of ['sources/lifecycle', 'config/preferences', 'config/storage', 'errors', 'integration/plugin-evidence'])
        assert(code.includes('import("@fbincon/statusline-cli/' + path + '")'), path);
    assert(code.includes('import("@fbincon/statusline-core/i18n/messages")'));
    assert.match(code, /from "@fbincon\/statusline-core\/config\/validation"/u);
    await bundleRuntimeCommand(repoRoot, runtimeTarget);
    assert.deepEqual(readFileSync(file), bytes);
    assert.deepEqual(readFileSync(file + '.map'), map);

    writeFileSync(lazy, 'throw new Error("Ordinary runtime loaded the lazy source entry");\n');
    writeFileSync(join(stage, 'integration/plugin-evidence.js'), 'throw new Error("Ordinary runtime loaded optional Mod evidence");\n');
    const packed = (await import(pathToFileURL(file).href) as { runtimeCommand: typeof runtimeCommand }).runtimeCommand;
    for (const version of [1, 2, 3]) {
        const unpackedDir = join(scratch, 'source ' + version), packedDir = join(scratch, 'packed ' + version);
        for (const directory of [unpackedDir, packedDir]) {
            mkdirSync(directory);
            writeFileSync(join(directory, 'claude-statusline-runtime.json'), preferences);
        }
        for (const [operation, payload] of [['read', read], ['observe', { observations: [heartbeat] }], ['read', read]] as const) {
            const input = request(version, operation, payload), expected = await invoke(runtimeCommand, unpackedDir, input);
            assert.equal(expected.status, 0, expected.stdout);
            const result = JSON.parse(expected.stdout).result;
            if (operation === 'observe') assert.equal(result.accepted, 1);
            else if (result.state !== null) assert.equal(result.fresh, true);
            assert.deepEqual(await invoke(packed, packedDir, input), expected);
        }
    }

    await bundleSourceLifecycle(repoRoot, sourceTarget);
    const lifecycleBytes = readFileSync(lazy), lifecycleMap = readFileSync(lazy + '.map');
    const lifecycleCode = lifecycleBytes.toString('utf8');
    assert(!lifecycleBytes.includes(resolve(repoRoot)) && !lifecycleMap.includes(resolve(repoRoot)));
    assert.doesNotMatch(lifecycleCode, /generated-locales\.js/u);
    for (const path of ['files', 'native', 'source-process'])
        assert(lifecycleCode.includes('from "@fbincon/statusline-platform/' + path + '"'), path);
    assert.match(lifecycleCode, /from "@fbincon\/statusline-core\/config\/validation"/u);
    await bundleSourceLifecycle(repoRoot, sourceTarget);
    assert.deepEqual(readFileSync(lazy), lifecycleBytes);
    assert.deepEqual(readFileSync(lazy + '.map'), lifecycleMap);

    const directory = join(scratch, 'errors and source lifecycle & fixture');
    mkdirSync(directory);
    writeFileSync(join(directory, 'statusline-ui.json'), '{"schema_version":1,"ui_language":"zh-CN"}');
    for (const [input, status] of [
        ['{', 2],
        ['{"protocol_version":2,"protocol_version":2}', 2],
        [' '.repeat(1048577), 2],
        [request(2, 'source_lifecycle', { ...lifecycle, project: directory }), 2],
        [request(3, 'source_lifecycle', {}), 2],
        [request(3, 'source_lifecycle', { ...lifecycle, session_id: 'invalid session', project: directory }), 2],
        [request(3, 'source_lifecycle', { ...lifecycle, project: directory }), 0],
    ] as const) {
        const expected = await invoke(runtimeCommand, directory, input);
        assert.equal(expected.status, status, expected.stdout);
        assert.equal(expected.stderr, '');
        if (status === 0) assert.equal(JSON.parse(expected.stdout).result.enabled, false);
        else assert.ok(JSON.parse(expected.stdout).error.message);
        assert.deepEqual(await invoke(packed, directory, input), expected);
    }
    const input = request(3, 'read', read);
    writeFileSync(join(directory, 'claude-statusline-runtime.json'), '{');
    const invalidPreferences = await invoke(runtimeCommand, directory, input);
    assert.equal(invalidPreferences.status, 2);
    assert.deepEqual(await invoke(packed, directory, input), invalidPreferences);
    const outputError = new ConfigError('errors.runtime.invalid', { FILENAME: 'fixture', error: 'bad input' });
    const localized = await invoke(runtimeCommand, directory, input, outputError);
    assert.equal(localized.status, 2);
    assert.match(localized.stderr, /fixture/u);
    assert.deepEqual(await invoke(packed, directory, input, outputError), localized);

    const [{ ConfigurationService }, { SourceService }] = await Promise.all([
        import('@fbincon/statusline-cli/config/service'), import('@fbincon/statusline-cli/sources/service'),
    ]);
    const service = new SourceService(new ConfigurationService({
        configDir: directory, hostVersion: () => null, launch: { executable: process.execPath, args: [] },
    }), () => 2000);
    const change = (action: string, options: object) => service.mutate({ action, id: 'fixture', expected_revision: service.read().revision, ...options });
    change('add', { source: {
        name: 'Fixture', kind: 'command', scope: { project: null, session: null, agent: null }, ttl_seconds: 30,
        settings: { executable: process.execPath, args: ['-e', 'process.stdout.write("42")'], cwd: directory, input: {}, output: 'text' },
    } });
    const revision = service.review('fixture').review_revision;
    change('enable', { review_revision: revision });
    change('auto-on', { review_revision: revision });

    const launched: { executable: string; args: readonly string[] }[] = [];
    const spy = t.mock.method(childProcess, 'spawn', (executable: string, args: readonly string[]) => {
        launched.push({ executable, args });
        return new ChildProcess();
    });
    syncBuiltinESMExports();
    try {
        // An absent project avoids a Git invocation. The global command uses a mock worker.
        const tick = request(3, 'source_lifecycle', { ...lifecycle, epoch: 'command-epoch', event: 'tick', project: join(directory, 'absent') });
        const result = await invoke(packed, directory, tick);
        assert.equal(result.status, 0, result.stdout);
        assert.equal(JSON.parse(result.stdout).result.scheduled, 1);
        assert.equal(launched.length, 1);
        assert.equal(launched[0]!.executable, process.execPath);
        assert.deepEqual(launched[0]!.args, [
            join(stage, 'entry.js'), 'source', '--config-dir', directory, '_worker', service.jobs()[0]!.id,
        ]);
    } finally {
        spy.mock.restore();
        syncBuiltinESMExports();
    }
});
