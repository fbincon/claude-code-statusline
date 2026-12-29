import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, ftruncateSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIAGNOSTIC_REPORT_VERSION, type DiagnosticReport } from '@fbincon/statusline-core/diagnostics/report';
import type { DiagnoseResult } from '@fbincon/statusline-core/contracts/ui';
import type { PresentationEvidence } from '@fbincon/statusline-core/editor/preview-evidence';
import { FILE_RULES, PRODUCT_ROOT, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { t as translate } from '@fbincon/statusline-core/i18n/messages';
import { MAX_DIAGNOSTIC_BYTES } from '@fbincon/statusline-platform/diagnostic-files';
import { commandFor } from '@fbincon/statusline-platform/commands';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { main, type CliEnvironment } from '../src/main.js';
import { jsonBytes } from '../src/config/storage.js';
import { config } from './render-support.js';

function fixture(t: TestContext) {
    const root = mkdtempSync(join(tmpdir(), 'diagnostic private workspace 中文 '));
    t.after(() => removeTree(root));
    async function run(args: string[], overrides: CliEnvironment = {}) {
        let stdout = '', stderr = '';
        const exit = await main(args, { configDir: root, hostVersion: () => null, ...overrides,
            stdout: value => { stdout += value; }, stderr: value => { stderr += value; } });
        return { exit, stdout, stderr };
    }
    return { root, run };
}

function snapshot(directory: string): unknown {
    return readdirSync(directory).sort().map(name => {
        const path = join(directory, name), stat = lstatSync(path);
        return [name, stat.mode, stat.isDirectory() ? snapshot(path) : readFileSync(path)];
    });
}

type DiagnosticOutput = { diagnostics: DiagnosticReport; error?: { code: string; message: string } };
function parse(value: { stdout: string; stderr: string }, redacted = false) {
    assert.equal(value.stderr, '');
    const report: DiagnosticOutput = JSON.parse(value.stdout);
    assert.equal(report.diagnostics.schema_version, DIAGNOSTIC_REPORT_VERSION);
    assert.equal(report.diagnostics.redacted, redacted);
    if (redacted) for (const result of [...report.diagnostics.checks, ...report.diagnostics.probes])
        assert.equal(Object.hasOwn(result.target, 'path'), false);
    return report;
}

test('doctor marks the actual runtime override as a file and keeps configuration bytes and modes', async t => {
    const { root, run } = fixture(t);
    const runtime = join(root, 'alternate storage private');
    const sessions = join(root, 'sessions outside product storage');
    const previousRuntime = process.env.CLAUDE_STATUSLINE_RUNTIME_DIR, previousSessions = process.env.CLAUDE_STATUSLINE_SESSIONS_DIR;
    t.after(() => {
        if (previousRuntime === undefined) delete process.env.CLAUDE_STATUSLINE_RUNTIME_DIR;
        else process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = previousRuntime;
        if (previousSessions === undefined) delete process.env.CLAUDE_STATUSLINE_SESSIONS_DIR;
        else process.env.CLAUDE_STATUSLINE_SESSIONS_DIR = previousSessions;
    });
    process.env.CLAUDE_STATUSLINE_RUNTIME_DIR = runtime;
    process.env.CLAUDE_STATUSLINE_SESSIONS_DIR = sessions;
    writeFileSync(runtime, 'private runtime contents', { mode: 0o640 });
    writeFileSync(sessions, 'unrelated sessions override');
    const legacyRuntime = join(root, 'statusline_runtime');
    mkdirSync(legacyRuntime);
    for (const layout of ['legacy', 'current'] as const) {
        if (layout === 'current') claimLayoutRoot(root, layout);
        const preference = join(root, roleRelative('collection', layout));
        mkdirSync(dirname(preference), { recursive: true });
        writeFileSync(preference, '{damaged preference', { mode: 0o600 });
        const before = snapshot(root);
        const response = await run(['--language', 'zh-CN', 'doctor', '--json']);
        assert.equal(response.exit, 1);
        const { diagnostics } = parse(response);
        assert.equal(diagnostics.command, 'doctor');
        const checked = diagnostics.checks.find(check => check.code === 'storage_not_directory');
        assert.ok(checked);
        assert.deepEqual(checked.target, { kind: 'storage', role: 'runtime-root', path: runtime });
        assert.equal(checked.severity, 'error');
        assert.equal(checked.evidence.state, 'invalid');
        assert.equal(checked.next_action, 'check_storage');
        assert.ok(checked.next_action_message);
        assert.equal(checked.next_action_message, translate('diagnostics.action.check_storage', 'zh-CN'));
        assert.match(checked.next_action_message, /[\u4e00-\u9fff]/u);
        assert.ok(diagnostics.checks.some(check => check.target.role === 'cache-root' && check.target.path === runtime));
        assert.ok(diagnostics.checks.some(check => check.code === 'preference_invalid' && check.target.path === preference));
        assert.ok(diagnostics.probes.some(probe => probe.target.path === runtime && probe.effect === 'temporary_file' && probe.outcome === 'skipped'));
        const productRoot = layout === 'legacy' ? legacyRuntime : join(root, PRODUCT_ROOT);
        assert.ok(diagnostics.probes.some(probe => probe.target.path === productRoot && probe.effect === 'temporary_file' && probe.outcome === 'completed'));
        assert.ok(diagnostics.probes.some(probe => probe.target.role === 'terminal' && probe.outcome === 'skipped'));
        assert.ok(diagnostics.probes.every(probe => probe.target.path !== sessions));

        const shared = await run(['doctor', '--json', '--redact']);
        assert.equal(shared.exit, 1);
        const finding = parse(shared, true).diagnostics.checks.find(check => check.code === 'storage_not_directory');
        assert.ok(finding);
        assert.deepEqual(finding.target, { kind: 'storage', role: 'runtime-root' });
        assert.deepEqual(finding.evidence, { state: 'invalid' });
        assert.equal(finding.message, undefined);
        for (const privateText of [root, runtime, sessions, 'damaged preference', 'private runtime contents'])
            assert.ok(!shared.stdout.includes(privateText), privateText);
        const text = await run(['doctor']);
        assert.equal(text.exit, 1);
        assert.ok(text.stdout.includes(runtime));
        assert.deepEqual(snapshot(root), before);
    }
});

test('diagnose adds shared findings and exposes observed zero independently of missing input', async t => {
    const { root, run } = fixture(t);
    const display = join(root, FILE_RULES.display.path);
    const input = join(root, 'private capture.json');
    writeFileSync(display, jsonBytes(config(['model', 'cache-misses'])), { mode: 0o600 });
    const session = 'private-session-id', model = 'private-model-name';
    const report = async (misses: number | undefined) => {
        writeFileSync(input, JSON.stringify({ session_id: session, prompt_id: 'private-prompt-id',
            model: { id: model }, prompt_cache: { misses } }), { mode: 0o640 });
        const before = snapshot(root);
        const response = await run(['diagnose', '--input', input, '--width', '80', '--input-only', '--json']);
        assert.equal(response.exit, 0);
        assert.deepEqual(snapshot(root), before);
        const local: DiagnoseResult & DiagnosticOutput & { presentation: PresentationEvidence } = JSON.parse(response.stdout);
        assert.equal(local.diagnostics.command, 'diagnose');
        assert.deepEqual(local.presentation, { input: 'supplied', settings: 'saved', width: 80, padding: 0 });
        assert.equal(local.session_id, session);
        assert.ok(local.output.some(row => row.spans.some(span => span.text.includes(model))));
        assert.ok(local.diagnostics.probes.every(probe => probe.effect === 'read_local'));
        assert.ok(local.diagnostics.probes.some(probe => probe.target.role === 'observations' && probe.outcome === 'skipped'));
        const observed = local.diagnostics.checks.find(check => check.target.type_id === 'cache-misses');
        assert.equal(observed?.code, misses === undefined ? 'observation_not_observed' : 'observation_observed');
        assert.equal(observed?.evidence.state, misses === undefined ? 'not_observed' : 'observed');

        const shared = await run(['diagnose', '--input', input, '--input-only', '--redact']);
        assert.equal(shared.exit, 0);
        assert.deepEqual(Object.keys(parse(shared, true)), ['diagnostics']);
        for (const privateText of [root, input, session, model, 'private-prompt-id', 'observed_at', 'spans'])
            assert.ok(!shared.stdout.includes(privateText), privateText);
        assert.deepEqual(snapshot(root), before);
    };
    await report(0);
    await report(undefined);
});

test('saved input diagnosis refuses a mixed snapshot during a real configuration transaction', async t => {
    const { root, run } = fixture(t);
    const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
    const journal = new URL('../src/recovery/journal.js', import.meta.url).href;
    const display = join(root, FILE_RULES.display.path), settings = join(root, FILE_RULES.settings.path);
    const gate = join(root, 'continue transaction'), input = join(root, 'private capture.json');
    const oldDisplay = jsonBytes(config(['model']));
    const oldSettings = jsonBytes({ statusLine: { type: 'command',
        command: commandFor({ executable: process.execPath, args: [entry] }, 'render'), padding: 1 } });
    writeFileSync(display, oldDisplay, { mode: 0o600 });
    writeFileSync(settings, oldSettings, { mode: 0o600 });
    writeFileSync(input, JSON.stringify({ model: { id: 'unshared-model' }, cwd: root }));
    const init = `import { existsSync, writeSync } from 'node:fs';
      import { observeTransactions } from ${JSON.stringify(journal)};
      observeTransactions((point, current) => {
        if (point !== 'applied:0' || current.action !== 'config-apply') return;
        writeSync(1, 'ready\\n');
        const deadline = Date.now() + 30000;
        while (!existsSync(${JSON.stringify(gate)})) {
          if (Date.now() >= deadline) throw new Error('Timed out waiting at the publication checkpoint');
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      });`;
    const preload = 'data:text/javascript;base64,' + Buffer.from(init).toString('base64');
    const child = spawn(process.execPath, ['--import', preload, entry, 'config', '--config-dir', root, 'apply',
        '--items', 'context-remaining', '--colors', 'off', '--palette', 'default', '--directory-style', 'full',
        '--separator-style', 'classic', '--padding', '7', '--refresh-interval', 'event', '--hide-vim-mode-indicator', 'off'],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    const closed = once(child, 'close');
    const diagnostic = ['diagnose', '--input', input, '--input-only'];
    try {
        const firstOutput = await Promise.race([
            once(child.stdout, 'data').then(([chunk]) => String(chunk)),
            closed.then(([status]) => assert.fail('Writer exited before pausing (' + status + ') ' + stderr)),
        ]);
        assert.match(firstOutput, /^ready\r?\n/u);
        const partialDisplay = readFileSync(display);
        assert.notDeepEqual(partialDisplay, oldDisplay);
        assert.deepEqual(readFileSync(settings), oldSettings);
        const partialModes = [lstatSync(display).mode, lstatSync(settings).mode];
        for (const flag of ['--json', '--redact']) {
            const result = await run([...diagnostic, flag]);
            assert.equal(result.exit, 2);
            const report = parse(result, flag === '--redact');
            assert.equal(report.error?.code, 'configuration_conflict');
            assert.equal(report.diagnostics.checks[0]?.code, 'configuration_conflict');
            assert.equal(report.diagnostics.checks[0]?.evidence.state, 'conflict');
            assert.equal(report.diagnostics.checks[0]?.target.role, 'configuration-root');
            assert(report.diagnostics.probes.some(probe => probe.target.role === 'configuration-root' && probe.outcome === 'failed'));
            assert(!Object.hasOwn(report, 'presentation'));
            if (flag === '--redact')
                for (const value of [root, input, 'unshared-model']) assert(!result.stdout.includes(value));
        }
        assert.deepEqual(readFileSync(display), partialDisplay);
        assert.deepEqual(readFileSync(settings), oldSettings);
        assert.deepEqual([lstatSync(display).mode, lstatSync(settings).mode], partialModes);
    } finally {
        writeFileSync(gate, '');
        await closed;
    }
    const [status] = await closed;
    assert.equal(status, 0, stderr);
    const saved = await run([...diagnostic, '--json']);
    assert.equal(saved.exit, 0);
    const report = JSON.parse(saved.stdout) as DiagnoseResult & { presentation: PresentationEvidence };
    assert.equal(report.presentation.settings, 'saved');
    assert.equal(report.presentation.padding, 7);
    assert(report.instances.some(instance => instance.enabled && instance.type_id === 'context-remaining'));
});

test('machine diagnostics keep early and read failures on stdout with safe shareable errors', async t => {
    const { root, run } = fixture(t), secret = join(root, 'private missing file.json');
    const missing = await run(['diagnose', '--input', secret, '--json']);
    assert.equal(missing.exit, 2);
    const local = parse(missing);
    assert.equal(local.error?.code, 'io_error');
    assert.ok(local.error?.message.includes(secret));
    assert.equal(local.diagnostics.checks[0]?.code, 'input_file_missing');

    for (const [args, reason] of [
        [['--language', 'zh-CN', 'diagnose', '--input', secret, '--redact'], 'input_file_missing'],
        [['diagnose', '--config-dir=', '--input', secret, '--redact'], 'invalid_request'],
        [['doctor', '--redact', '--config-dir='], 'invalid_request'],
        [['doctor', '--json', '--redact', '--unknown=' + secret], 'invalid_request'],
        [['diagnose', '--input', '-', '--redact'], 'input_invalid_json'],
    ] as const) {
        const response = await run([...args], { stdin: () => '{"unclosed":"' + secret });
        assert.equal(response.exit, 2);
        const report = parse(response, true);
        assert.equal(report.error?.code, reason);
        assert.equal(report.diagnostics.checks[0]?.code, reason);
        assert.equal(report.diagnostics.checks[0]?.severity, 'error');
        assert.ok(!response.stdout.includes(secret));
        assert.ok(!response.stdout.includes('unclosed'));
    }
    assert.deepEqual(readdirSync(root), []);
});

test('doctor keeps checking storage after an unreadable settings file without inferring missing hooks or bindings', async t => {
    const { root, run } = fixture(t), settingsPath = join(root, FILE_RULES.settings.path);
    const privateValue = 'unfinished private settings';
    writeFileSync(settingsPath, '{"private":"' + privateValue, { mode: 0o640 });
    const before = snapshot(root);
    const version = { hostVersion: () => [2, 1, 332] };
    const response = await run(['--language', 'en', 'doctor', '--json'], version);
    assert.equal(response.exit, 1);
    const { diagnostics } = parse(response);
    const failure = diagnostics.checks.find(check => check.code === 'settings_unavailable');
    assert.equal(failure?.severity, 'error');
    assert.equal(failure?.target.path, settingsPath);
    assert.equal(failure?.next_action, 'check_configuration');
    assert.ok(diagnostics.checks.some(check => check.code === 'storage_root_selected'));
    assert.ok(!diagnostics.checks.some(check => check.code.startsWith('statusline_binding_') ||
        check.target.role === 'hook' || check.code.startsWith('editor_hook_') || check.code.startsWith('agent_row_route_')));
    const text = await run(['--language', 'en', 'doctor'], version);
    assert.equal(text.exit, 1);
    assert.ok(failure?.message && text.stdout.includes('[ERROR] ' + failure.message + '\n'));
    const shared = await run(['doctor', '--redact'], version);
    assert.equal(shared.exit, 1);
    assert.ok(parse(shared, true).diagnostics.checks.some(check => check.code === 'settings_unavailable'));
    assert.ok(!shared.stdout.includes(privateValue));
    assert.deepEqual(snapshot(root), before);

    writeFileSync(settingsPath, '{}\n');
    const empty = await run(['doctor', '--json'], version);
    assert.equal(empty.exit, 1);
    const readable = parse(empty).diagnostics.checks;
    assert.ok(readable.some(check => check.code === 'statusline_binding_mismatch'));
    assert.ok(readable.some(check => check.code === 'hook_count_unexpected'));
});

test('diagnose classifies a byte-limited UTF-8 capture on stdin before decoding', t => {
    const { root } = fixture(t);
    const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
    // The read stops after the first byte of this final character.
    const path = join(root, 'oversize-stdin.bin'), tail = Buffer.from('雪');
    const output = openSync(path, 'w', 0o600);
    try {
        ftruncateSync(output, MAX_DIAGNOSTIC_BYTES + tail.length);
        assert.equal(writeSync(output, tail, 0, tail.length, MAX_DIAGNOSTIC_BYTES), tail.length);
    } finally { closeSync(output); }
    for (const flag of ['--json', '--redact']) {
        const fd = openSync(path, 'r');
        try {
            const result = spawnSync(process.execPath, [
                entry, 'diagnose', '--config-dir', root, '--input', '-', flag,
            ], { stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 20000, windowsHide: true });
            assert.ifError(result.error);
            assert.equal(result.status, 2, result.stderr);
            const { diagnostics, error } = parse(result, flag === '--redact');
            assert.equal(error?.code, flag === '--redact' ? 'input_too_large' : 'invalid_request');
            const failure = diagnostics.checks[0];
            assert.equal(failure?.code, 'input_too_large');
            assert.deepEqual(failure?.target, { kind: 'input', role: 'stdin' });
            assert.deepEqual(diagnostics.probes, [{ target: { kind: 'input', role: 'stdin' }, effect: 'read_local', outcome: 'failed' }]);
        } finally { closeSync(fd); }
    }
});
