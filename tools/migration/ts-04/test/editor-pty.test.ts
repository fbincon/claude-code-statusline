import test from 'node:test';
import { fixture, assert, fs, join } from './support.js';
import { openPty } from './pty.js';
import { t } from '@fbincon/statusline-core/i18n/messages';
import { roleRelative } from '@fbincon/statusline-core/config/file-rules';
const posix = { skip: process.platform === 'win32' ? 'POSIX PTY; Windows uses separate console acceptance' : false, timeout: 15000 };
for (const [width, height] of [[64, 18], [64, 19], [64, 20], [80, 24], [120, 30], [80, 48]])
    test(`real external TS editor save and full terminal restoration at ${width}x${height}`, posix, async (t) => {
        const f = await fixture(t), pty = openPty(f.root, width, height);
        try {
            await pty.wait(output => output.includes('Configure Status Line'));
            pty.send(' \x13');
            await pty.exited();
            assert.equal(pty.child.exitCode, 0);
            assert.ok(fs.existsSync(f.displayPath));
            assert.equal(JSON.parse(fs.readFileSync(f.displayPath, 'utf8')).instances[0].enabled, false);
            assert.deepEqual(pty.attributes(), pty.before);
            const captured = pty.captured();
            assert.ok(captured.includes(Buffer.from('\x1b[?1049l')));
            assert.ok(captured.toString().includes('Status line configuration updated.'));
            assert.deepEqual(pty.captured(1), captured.subarray(1));
            assert.equal(pty.captured(captured.length).length, 0);
            assert.throws(() => pty.captured(captured.length + 1), /Invalid PTY offset/u);
        }
        finally {
            await pty.close();
        }
    });
test('real external TS editor cancel, Unicode input and resize preserve configuration bytes', posix, async (t) => {
    const f = await fixture(t), bytes = f.bytes(), pty = openPty(f.root);
    try {
        await pty.wait(output => output.includes('Configure Status Line'));
        pty.send('/中文 é 👩🏽‍💻');
        await pty.wait(output => output.includes('中文'));
        pty.resize(32, 12);
        await pty.wait(output => output.includes('Terminal too small'));
        pty.resize(120, 30);
        await pty.wait(output => output.includes('\x1b[30;1H'));
        pty.send('\x07\x1b');
        await pty.exited();
        assert.equal(pty.child.exitCode, 0);
        assert.deepEqual(f.bytes(), bytes);
        assert.deepEqual(pty.attributes(), pty.before);
    }
    finally {
        await pty.close();
    }
});
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const)
    test(`external TS editor restores terminal after ${signal}`, posix, async (t) => {
        const f = await fixture(t), bytes = f.bytes(), pty = openPty(f.root);
        try {
            await pty.wait(output => output.includes('Configure Status Line'));
            if (signal === 'SIGINT') {
                pty.send('\r\t\t\t\x1b[F\r\r');
                await pty.wait(output => output.includes('New key for Save display'));
                pty.send('\x03');
                await pty.wait(output => output.includes('Ctrl+C interrupts'));
            }
            pty.child.kill(signal);
            await pty.exited();
            assert.equal(pty.child.exitCode, code);
            assert.deepEqual(f.bytes(), bytes);
            assert.deepEqual(pty.attributes(), pty.before);
        }
        finally {
            await pty.close();
        }
    });
test('bridge timeout returns a bounded result without summary or configuration writes', posix, async (t) => {
    const f = await fixture(t), bytes = f.bytes(), directory = join(f.root, 'statusline_runtime/slash_tui/invocation-test');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const result = join(directory, 'result.json'), pty = openPty(f.root, 80, 24, { CLAUDE_STATUSLINE_SLASH_RESULT: result, CLAUDE_STATUSLINE_SLASH_DEADLINE_SECONDS: '0.2' });
    try {
        await pty.exited();
        assert.equal(pty.child.exitCode, 0);
        assert.equal(JSON.parse(fs.readFileSync(result, 'utf8')).outcome, 'timed-out');
        assert.deepEqual(f.bytes(), bytes);
        assert.deepEqual(pty.attributes(), pty.before);
    }
    finally {
        await pty.close();
    }
});

test('Alt, delayed CSI and pasted commands preserve an external draft until explicit Save', posix, async t => {
    const f = await fixture(t), before = f.bytes(), p = openPty(f.root);
    try {
        await p.wait(output => output.includes('Configure Status Line'));
        p.send(' \x1bf');
        await p.wait(output => output.includes('Configure Status Line *'));
        const offset = p.captured().toString().length;
        p.send('\x1b[');
        await new Promise(resolve => setTimeout(resolve, 100));
        p.send('B');
        await p.wait(output => output.slice(offset).includes('Configure Status Line *'));
        assert(!p.captured().toString().includes('Discard unsaved configuration changes?'));
        p.send('\x1b');
        await p.wait(output => output.includes('› Continue editing'));
        const confirm = p.captured().toString().length;
        p.send('\x1b\r\x1b[200~down\x1b[201~\x1b[200~return\x1b[201~\x13');
        await p.wait(output => output.slice(confirm).includes('› Continue editing'));
        assert.deepEqual(f.bytes(), before);
        const keep = p.captured().toString().length;
        p.send('\r'); await p.wait(output => output.slice(keep).includes('Configure Status Line *'));
        p.send('\x13'); await p.exited(); assert.equal(p.child.exitCode, 0);
        assert.equal(JSON.parse(fs.readFileSync(f.displayPath,'utf8')).instances[0].enabled, false);
        assert.deepEqual(p.attributes(),p.before);
    } finally { await p.close(); }
});

test('pasting key names into the last source field never writes before explicit save', posix, async context => {
    const f = await fixture(context), p = openPty(f.root, 120, 30), registry = join(f.root, 'claude-statusline-sources.json');
    const paste = (value: string) => '\x1b[200~' + value + '\x1b[201~';
    try {
        await p.wait(output => output.includes('Configure Status Line'));
        p.send('\x19\r\r' + paste('probe') + '\t' + paste(join(f.root, 'probe.json')) + '\t'.repeat(8));
        p.send(['enter','return','tab','escape','R'].map(paste).join(''));
        await p.wait(output => output.includes('enterreturntabescapeR'));
        assert.equal(fs.existsSync(registry), false);
        p.send('\x13'); await p.wait(output => output.includes(t('sources.saved', 'en')));
        const [source] = JSON.parse(fs.readFileSync(registry,'utf8')).sources;
        assert.equal(source.id, 'probe'); assert.equal(source.settings.unit, 'enterreturntabescapeR');
        assert.equal(source.enabled, false);
        const returned = p.captured().toString('utf8').length;
        p.send('\x07');
        await p.wait(output => output.slice(returned).includes(t('sources.add', 'en')));
        for (const [key, name] of [['R','Reload uppercase'],['r','Reload lowercase']] as const) {
            const current = await f.backend.request('sources_read');
            await f.backend.request('sources_apply', { action:'edit', expected_revision:current.revision, id:source.id,
                source:{ name, kind:source.kind, scope:source.scope, ttl_seconds:source.ttl_seconds, settings:source.settings } });
            const saved = fs.readFileSync(registry);
            p.send(key); await p.wait(output => output.includes(name)); assert.deepEqual(fs.readFileSync(registry), saved);
        }
        const saved = fs.readFileSync(registry);
        p.send('\x07\x1b'); await p.exited(); assert.equal(p.child.exitCode, 0);
        assert.deepEqual(fs.readFileSync(registry), saved); assert.deepEqual(p.attributes(),p.before);
    } finally { await p.close(); }
});

test('setup persists uppercase and lowercase language shortcuts exactly once each', posix, async context => {
    const f = await fixture(context), before = f.bytes(), pref = join(f.root, roleRelative('ui-language', 'current'));
    const p = openPty(f.root, 100, 30, {}, 'en', {executable:f.launch.executable,args:[...f.launch.args,'setup','--config-dir',f.root],cwd:f.root});
    try {
        await p.wait(output => output.includes(t('setup.title','en')));
        for (const [key, language] of [['L','zh-CN'], ['l','zh-TW']] as const) {
            p.send(key); await p.wait(output => output.includes(t('setup.title',language)));
            assert.equal(JSON.parse(fs.readFileSync(pref,'utf8')).ui_language, language);
            assert.equal(fs.existsSync(join(f.root, roleRelative('ui-language', 'legacy'))), false);
        }
        p.send('\x1b'); await p.exited(); assert.equal(p.child.exitCode,0);
        assert.deepEqual(f.bytes(),before); assert.deepEqual(p.attributes(),p.before);
    } finally { await p.close(); }
});

test('a terminal migration defaults to cancel and confirms only the displayed revision', posix, async context => {
    const f = await fixture(context), before = f.bytes();
    const legacy = join(f.root, roleRelative('ui-language', 'legacy'));
    const current = join(f.root, roleRelative('ui-language', 'current'));
    const preference = (language: string) => Buffer.from(JSON.stringify({ schema_version: 1, ui_language: language }) + '\r\n');
    let expected = preference('ja');
    fs.writeFileSync(legacy, expected, { mode: 0o600 });
    const entries = fs.readdirSync(f.root).sort();
    for (const action of ['cancel', 'concurrent edit', 'confirm']) {
        const terminal = openPty(f.root, 120, 36, {}, 'en', {
            executable: f.launch.executable, cwd: f.root,
            args: [...f.launch.args, '--language', 'en', 'migrate', '--config-dir', f.root, '--apply'],
        });
        try {
            await terminal.wait(output => output.includes(t('migration.confirm', 'en')));
            assert.deepEqual(fs.readdirSync(f.root).sort(), entries);
            assert.deepEqual(fs.readFileSync(legacy), expected);
            if (action === 'concurrent edit') {
                expected = preference('zh-CN');
                fs.writeFileSync(legacy, expected);
            }
            terminal.send(action === 'cancel' ? '\r' : 'yes\r');
            await terminal.exited();
            const output = terminal.captured().toString('utf8');
            assert.equal(terminal.child.exitCode, action === 'concurrent edit' ? 2 : 0, output);
            assert.deepEqual(terminal.attributes(), terminal.before);
            assert.deepEqual(f.bytes(), before);
            assert.deepEqual(fs.readFileSync(legacy), expected);
            if (action === 'confirm') assert.deepEqual(fs.readFileSync(current), expected);
            else {
                assert(output.includes(t(action === 'cancel' ? 'migration.cancelled' : 'migration.changed', 'en')), output);
                assert.deepEqual(fs.readdirSync(f.root).sort(), entries);
            }
        } finally { await terminal.close(); }
    }
});
