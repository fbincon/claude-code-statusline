import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { EDITOR_SHORTCUTS_FILENAME } from '@fbincon/statusline-core/contracts/ui';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { main } from '../src/main.js';
import { EDITOR_SHORTCUTS_MAX_BYTES } from '../src/config/shortcut-document.js';

function fixture(t: TestContext) {
    const root = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline-keys-')));
    t.after(() => { removeTree(root); assert.equal(fs.existsSync(root), false); });
    const config = join(root, '配置 & settings');
    fs.mkdirSync(config);
    const file = join(config, EDITOR_SHORTCUTS_FILENAME);
    const snapshot = () => ({ bytes: fs.readFileSync(file), mode: fs.statSync(file).mode });
    const run = async (...args: string[]) => {
        let stdout = '', stderr = '';
        const status = await main(['--language=en', 'config', '--config-dir', config, 'shortcuts', ...args], {
            stdout: chunk => { stdout += chunk; }, stderr: chunk => { stderr += chunk; },
        });
        return { status, stdout, stderr };
    };
    const json = async (operation: string, ...args: string[]) => {
        const result = await run(operation, '--json', ...args);
        assert.equal(result.stderr, '');
        return { status: result.status, data: JSON.parse(result.stdout) };
    };
    return { root, config, file, snapshot, run, json };
}

test('shortcut CLI help works from the public entry point and uses literal transfer paths', t => {
    const { root, config } = fixture(t);
    const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
    const run = (...args: string[]) => spawnSync(process.execPath, [entry, '--language=en', 'config', '--config-dir', config, ...args],
        { cwd: root, encoding: 'utf8', timeout: 10_000 });
    const help = run('shortcuts', '--help');
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /set ACTION KEY \[--scope shared\|terminal\|native\]/u);
    assert.match(help.stdout, /--expected-revision REV/u);
    assert.match(help.stdout, /Reset without an action or scope restores all defaults/u);
    assert.match(run('--help').stdout, /shortcuts\s+view or change editor shortcuts/u);
    assert.equal(run('shortcuts', 'invalid', '--help').status, 2);
    assert.equal(run('shortcuts', 'set', '--scope', '--help').status, 2);
    const exported = run('shortcuts', 'export', '--json', '--', '--sample-快捷键.json');
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(JSON.parse(exported.stdout).path, join(root, '--sample-快捷键.json'));
    assert.deepEqual(JSON.parse(fs.readFileSync(join(root, '--sample-快捷键.json'), 'utf8')), { schema_version: 1, bindings: {} });
    assert.deepEqual(fs.readdirSync(config), []);
});

test('an empty explicit shortcut directory cannot redirect an operation to the home directory', t => {
    const { root, config } = fixture(t);
    const entry = fileURLToPath(new URL('../src/entry.js', import.meta.url));
    const home = join(root, '.claude');
    fs.mkdirSync(home);
    const path = join(home, EDITOR_SHORTCUTS_FILENAME);
    const bytes = '{"schema_version":1,"bindings":{"save":"Z"}}';
    fs.writeFileSync(path, bytes);
    const mode = fs.statSync(path).mode;
    for (const flags of [['--config-dir='], ['--config-dir', ''], ['--config-dir', '  ']]) {
        const result = spawnSync(process.execPath, [entry, '--language=en', 'config', ...flags, 'shortcuts', 'reset'],
            { cwd: root, env: { ...process.env, HOME: root, USERPROFILE: root, CLAUDE_CONFIG_DIR: config }, encoding: 'utf8', timeout: 10_000 });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /--config-dir/);
        assert.equal(fs.readFileSync(path, 'utf8'), bytes);
        assert.equal(fs.statSync(path).mode, mode);
        assert.deepEqual(fs.readdirSync(config), []);
    }
});

test('shortcut CLI shows effective keys and keeps scoped defaults separate from inheritance', async t => {
    const { config, file, json } = fixture(t);
    const initial = await json('show', 'save');
    assert.equal(initial.status, 0);
    assert.equal(initial.data.revision, null);
    assert.deepEqual(initial.data.effective.save.terminal.list, ['Ctrl+S']);
    assert.deepEqual(initial.data.effective.save.native.list, ['S']);
    assert.deepEqual(Object.keys(initial.data.effective), ['save']);

    const preview = await json('set', 'save', 'z', '--dry-run', '--expected-revision', 'absent');
    assert.equal(preview.status, 0);
    assert.equal(preview.data.dry_run, true);
    assert.equal(preview.data.changed, true);
    assert.equal(preview.data.expected_revision, null);
    assert.deepEqual(preview.data.bindings, { save: 'Z' });
    assert.deepEqual(fs.readdirSync(config), []);

    const shared = await json('set', 'save', 'z', '--expected-revision', 'absent');
    assert.equal(shared.status, 0);
    assert.equal(shared.data.changed, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schema_version: 1, bindings: { save: 'Z' } });
    const terminal = await json('set', 'remove-item', 'ctrl+x', '--scope', 'terminal', '--expected-revision=' + shared.data.revision);
    assert.equal(terminal.status, 0);
    assert.equal(terminal.data.schema_version, 2);
    assert.deepEqual(terminal.data.bindings, { save: 'Z', terminal: { 'remove-item': 'Ctrl+X' } });
    assert.equal((await json('set', 'remove-item', 'Ctrl+X')).status, 2);

    assert.equal((await json('reset', 'save', '--scope', 'native', '--preset')).status, 0);
    const split = await json('show', 'save');
    assert.deepEqual(split.data.bindings.native, { save: null });
    assert.deepEqual(split.data.effective.save.terminal.list, ['Z']);
    assert.deepEqual(split.data.effective.save.native.list, ['S']);
    assert.equal((await json('reset', 'save', '--scope', 'native')).status, 0);
    assert.deepEqual((await json('show', 'save')).data.effective.save.native.list, ['Z']);

    const sharedAgain = await json('reset', '--scope', 'terminal');
    assert.equal(sharedAgain.data.schema_version, 1);
    assert.deepEqual(sharedAgain.data.bindings, { save: 'Z' });
    const same = await json('set', 'save', 'Z');
    assert.equal(same.status, 0);
    assert.equal(same.data.changed, false);
    assert.equal(same.data.revision, sharedAgain.data.revision);
    assert.equal((await json('reset', 'save', '--scope', 'native', '--preset')).status, 0);
    const removeBoth = await json('reset', 'save');
    assert.deepEqual(removeBoth.data.bindings, {});
    assert.equal(removeBoth.data.revision, null);
    assert.equal(fs.existsSync(file), false);
});

test('shortcut CLI reports conflicts and rejects stale, malformed and out-of-scope requests without writes', async t => {
    const { json, snapshot } = fixture(t);
    const saved = await json('set', 'save', 'Z');
    assert.equal(saved.status, 0);
    const before = snapshot();
    const conflict = await json('set', 'save', 'Ctrl+A', '--dry-run');
    assert.equal(conflict.status, 2);
    assert.equal(conflict.data.error.code, 'invalid_request');
    const location = conflict.data.error.localization;
    assert.equal(location.key, 'shortcuts.cli-conflict');
    assert.equal(location.params.context, 'list');
    assert.equal(location.params.first.key, 'shortcuts.action.save');
    assert.equal(location.params.second.key, 'shortcuts.action.add-item');
    const stale = await json('set', 'save', 'X', '--expected-revision', 'absent');
    assert.equal(stale.status, 2);
    assert.equal(stale.data.error.code, 'configuration_conflict');
    for (const args of [
        ['set', 'save', 'Y', '--expected-revision', 'bogus'],
        ['set', 'save', 'y', '--unknown'],
        ['set', 'finish', 'y', '--scope', 'terminal'],
        ['set', 'save', 'Ctrl+Shift+S'],
        ['reset', '--preset'],
        ['reset', 'save', '--scope', 'shared', '--preset'],
        ['show', 'not-an-action'],
        ['show', '--overwrite'],
    ] as const) {
        const [operation, ...rest] = args;
        const invalid = await json(operation, ...rest);
        assert.equal(invalid.status, 2, args.join(' '));
        assert.equal(invalid.data.error.code, 'invalid_request', args.join(' '));
        assert.deepEqual(snapshot(), before);
    }
});

test('shortcut import previews bind the target and source revisions and require explicit replacement', async t => {
    const { root, config, file, json, run, snapshot } = fixture(t);
    const live = await json('set', 'save', 'Z');
    assert.equal(live.status, 0);
    const source = join(root, '迁移 & 快捷键.json');
    const imported = { schema_version: 2, bindings: { redo: 'J', native: { save: 'Z' } } };
    const sourceBytes = JSON.stringify(imported) + '\n';
    fs.writeFileSync(source, sourceBytes);
    const original = snapshot();
    const checked = await json('check', source);
    assert.equal(checked.status, 0);
    assert.equal(checked.data.valid, true);
    assert.equal(checked.data.source_revision, createHash('sha256').update(sourceBytes).digest('hex'));
    const flag = '--source-revision ' + checked.data.source_revision;
    assert.ok((await run('check', source)).stdout.includes(flag));
    const human = await run('import', source, '--dry-run');
    assert.equal(human.status, 0);
    assert.ok(human.stdout.includes(flag));
    assert.ok(human.stdout.includes(live.data.revision));
    assert.match(human.stdout, /Shared · save\s+Z → Preset/);
    assert.match(human.stdout, /Shared · redo\s+Preset → J/);
    assert.match(human.stdout, /Client · save\s+Inherit → Z/);

    const preview = await json('import', source, '--dry-run');
    assert.equal(preview.status, 0);
    assert.deepEqual(preview.data.bindings, imported.bindings);
    assert.equal(preview.data.expected_revision, live.data.revision);
    assert.equal(preview.data.source_revision, checked.data.source_revision);
    assert.equal(preview.data.requires_overwrite, true);
    const unapproved = await json('import', source);
    assert.equal(unapproved.status, 2);
    assert.equal(unapproved.data.error.localization.key, 'shortcuts.cli-overwrite');
    assert.deepEqual(snapshot(), original);
    assert.equal(fs.existsSync(join(config, 'backups')), false);

    fs.appendFileSync(source, '\n');
    const reviewed = ['--overwrite', '--expected-revision', preview.data.expected_revision, '--source-revision', preview.data.source_revision];
    const staleSource = await json('import', source, ...reviewed);
    assert.equal(staleSource.status, 2);
    assert.equal(staleSource.data.error.localization.key, 'shortcuts.cli-source-changed');
    assert.deepEqual(snapshot(), original);
    fs.writeFileSync(source, sourceBytes);
    const current = await json('set', 'save', 'Y');
    const afterModification = snapshot();
    const staleTarget = await json('import', source, ...reviewed);
    assert.equal(staleTarget.status, 2);
    assert.equal(staleTarget.data.error.code, 'configuration_conflict');
    assert.deepEqual(snapshot(), afterModification);
    const replacement = await json('import', source, '--overwrite', '--expected-revision', current.data.revision,
        '--source-revision', preview.data.source_revision);
    assert.equal(replacement.status, 0);
    assert.equal(replacement.data.changed, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), imported);
    assert.equal(fs.readFileSync(source, 'utf8'), sourceBytes);
    const backups = join(config, 'backups', 'statusline');
    const backedUp = fs.readdirSync(backups).some(name => {
        const path = join(backups, name, EDITOR_SHORTCUTS_FILENAME + '.before');
        return fs.existsSync(path) && fs.readFileSync(path).equals(afterModification.bytes);
    });
    assert.equal(backedUp, true);
});

test('shortcut CLI exports portable overrides and protects live preferences, backups and existing files', async t => {
    const { root, config, file, json, snapshot } = fixture(t);
    assert.equal((await json('set', 'save', 'Z')).status, 0);
    assert.equal((await json('reset', 'save', '--scope', 'native', '--preset')).status, 0);
    const stored = snapshot();
    const external = join(root, 'shortcuts 外部.json');
    fs.writeFileSync(external, 'keep\n');
    const unapproved = await json('export', external);
    assert.equal(unapproved.status, 2);
    assert.equal(unapproved.data.error.localization.key, 'errors.transfer.export_exists');
    assert.equal(fs.readFileSync(external, 'utf8'), 'keep\n');
    assert.equal((await json('export', external, '--overwrite')).status, 0);
    const content = JSON.parse(fs.readFileSync(external, 'utf8'));
    assert.deepEqual(content, { schema_version: 2, bindings: { save: 'Z', native: { save: null } } });
    assert.equal((await json('check', external)).data.valid, true);
    for (const protectedFile of [file, join(config, 'backups', 'statusline', 'existing', EDITOR_SHORTCUTS_FILENAME + '.before')]) {
        for (const operation of ['import', 'export', 'check']) {
            const result = await json(operation, protectedFile, ...(operation === 'check' ? [] : ['--overwrite']));
            assert.equal(result.status, 2);
            assert.equal(result.data.error.localization.key, 'shortcuts.cli-protected-path');
        }
        assert.deepEqual(snapshot(), stored);
    }
    if (process.platform !== 'win32') {
        const link = join(root, 'linked-keys.json');
        fs.symlinkSync(file, link);
        const refused = await json('export', link, '--overwrite');
        assert.equal(refused.status, 2);
        assert.equal(refused.data.error.localization.key, 'shortcuts.cli-protected-path');
        assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
        assert.deepEqual(snapshot(), stored);
    }
    if (process.platform === 'win32' || process.platform === 'darwin') {
        assert.equal((await json('reset')).status, 0);
        for (const name of [EDITOR_SHORTCUTS_FILENAME.toUpperCase(), 'BACKUPS/file.json']) {
            const blocked = await json('export', join(config, name));
            assert.equal(blocked.status, 2);
            assert.equal(blocked.data.error.localization.key, 'shortcuts.cli-protected-path');
        }
        assert.equal(fs.existsSync(file), false);
    }
});

test('shortcut import refuses malformed and projected documents while accepting valid older files', async t => {
    const { config, root, json } = fixture(t);
    const source = join(root, 'incoming.json');
    for (const bytes of [
        '{"schema_version":1,"bindings":{"save":"Z","save":"Y"}}',
        '{"schema_version":2,"bindings":{"native":{"save":null,"save":"Z"}}}',
        '{"schema_version":1.0,"bindings":{}}',
        '{"schema_version":1,"bindings":{"save":"Z","unknown":"X"}}',
        '{"schema_version":1,"bindings":{"undo":"Ctrl+Z","save":"Z"}}',
        '{"schema_version":1,"bindings":{"save":"Ctrl+A"}}',
        '{"schema_version":0,"bindings":{}}',
        '{"schema_version":3,"bindings":{}}',
        '{"schema_version":1,"bindings":{"native":{"save":"Z"}}}',
        '{"schema_version":2,"bindings":{"save":NaN}}',
        Buffer.from([0xff]),
        Buffer.alloc(EDITOR_SHORTCUTS_MAX_BYTES + 1, 0x20),
    ]) {
        fs.writeFileSync(source, bytes, { mode: 0o640 });
        const before = { bytes: fs.readFileSync(source), mode: fs.statSync(source).mode };
        assert.equal((await json('check', source)).status, 2);
        assert.equal((await json('import', source, '--overwrite')).status, 2);
        assert.deepEqual(fs.readdirSync(config), []);
        assert.deepEqual({ bytes: fs.readFileSync(source), mode: fs.statSync(source).mode }, before);
    }
    fs.writeFileSync(source, '{"schema_version":1,"bindings":{"save":"Z","pause-progress":"M"}}');
    const checked = await json('check', source);
    assert.equal(checked.status, 0);
    assert.equal(checked.data.schema_version, 1);
    const imported = await json('import', source);
    assert.equal(imported.status, 0);
    assert.equal(imported.data.schema_version, 2);
    assert.deepEqual(imported.data.bindings, { save: 'Z', 'pause-progress': 'M' });
});

test('shortcut CLI keeps warned files intact until an explicit repair and preserves future schema files', async t => {
    const { root, file, json, snapshot } = fixture(t);
    fs.writeFileSync(file, '{"schema_version":1,"bindings":{"save":"Z","future-action":"H"}}\n', { mode: 0o640 });
    const invalid = snapshot();
    const current = await json('check');
    assert.equal(current.status, 2);
    assert.equal(current.data.warning.key, 'shortcuts.invalid');
    const effective = await json('show', 'save');
    assert.equal(effective.status, 0);
    assert.deepEqual(effective.data.effective.save.terminal.list, ['Ctrl+S']);
    assert.equal((await json('set', 'save', 'Z')).status, 2);
    assert.equal((await json('reset', 'save')).status, 2);
    assert.equal((await json('export', join(root, 'separate.json'))).status, 2);
    assert.deepEqual(snapshot(), invalid);
    const repaired = await json('reset', '--expected-revision', current.data.revision);
    assert.equal(repaired.status, 0);
    assert.equal(repaired.data.changed, true);
    assert.equal(fs.existsSync(file), false);

    fs.writeFileSync(file, '{"schema_version":3,"bindings":{"save":"Z"}}\n', { mode: 0o640 });
    const future = snapshot();
    const source = join(root, 'separate.json');
    fs.writeFileSync(source, '{"schema_version":1,"bindings":{"save":"Z"}}');
    assert.equal((await json('check')).data.warning.key, 'shortcuts.future');
    for (const [operation, ...args] of [['reset'], ['import', source, '--overwrite'], ['set', 'save', 'Y']])
        assert.equal((await json(operation!, ...args)).data.error.localization.key, 'shortcuts.future');
    assert.deepEqual(snapshot(), future);
});
