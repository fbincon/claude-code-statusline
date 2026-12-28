import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { FILE_RULES, PRODUCT_ROOT, roleRelative, type FileRole, type Layout } from '@fbincon/statusline-core/config/file-rules';
import { ConfigError } from '@fbincon/statusline-core/config/validation';
import { renderMessage } from '@fbincon/statusline-core/i18n/messages';
import { claimLayoutRoot } from '@fbincon/statusline-platform/layout';
import { removeTree } from '@fbincon/statusline-platform/remove-tree';
import { readEditorShortcuts, setEditorShortcuts } from '../src/config/editor-shortcuts.js';
import { ensureLayout, withInstallationLayout } from '../src/config/layout.js';
import { readPreferences, setLanguage } from '../src/config/preferences.js';
import { ProfileService } from '../src/config/profiles.js';
import { ConfigurationService } from '../src/config/service.js';
import { shortcutCommand } from '../src/config/shortcut-command.js';
import { artifact, configurationLockPath, createStorage, jsonBytes } from '../src/config/storage.js';
import { exportBytes, preflightExport } from '../src/config/transfer.js';
import { diagnosticSnapshot } from '../src/diagnostics/service.js';
import { installContext } from '../src/integration/install.js';
import { hasOwnedUninstallBackup } from '../src/integration/ownership.js';
import { repairPreference } from '../src/integration/preference-repair.js';
import { displayForRender, render } from '../src/rendering/main.js';

function fixture(t: TestContext) {
    const scratch = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'statusline layouts 中文 & ')));
    t.after(() => { removeTree(scratch); assert.equal(fs.existsSync(scratch), false); });
    const root = join(scratch, 'Claude settings'), project = join(scratch, 'Project & sample');
    fs.mkdirSync(root, { mode: 0o700 });
    fs.mkdirSync(project);
    const launch = { executable: process.execPath, args: [join(scratch, 'candidate.js')] };
    const io = createStorage(), service = new ConfigurationService({ configDir: root, launch, hostVersion: () => null }, io);
    const file = (role: FileRole, layout: Layout = 'current') => join(root, roleRelative(role, layout));
    const current = () => withInstallationLayout(root, () => ensureLayout(root));
    return { scratch, root, project, launch, service, io, file, current };
}

function sampleFile(path: string, raw: Buffer): void {
    fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path, raw, { mode: 0o600 });
}

function state(path: string) {
    return { raw: fs.readFileSync(path), mode: fs.statSync(path).mode };
}

test('[active-layout-config] configuration, profiles, preferences, render and diagnosis share the selected paths', t => {
    const f = fixture(t);
    f.current();
    const { root, io, service, file } = f;
    const initial = service.read();
    assert.equal(initial.config_path, file('display'));
    assert.equal(configurationLockPath(root), file('config-lock'));
    const defaultConfig = { ...initial.display, theme: 'dark' as const };
    service.saveDisplay(defaultConfig, initial.revision);

    const profiles = new ProfileService(service, () => 'a'.repeat(32));
    const projectConfig = { ...initial.display, theme: 'light' as const };
    const profile = profiles.mutate({ action: 'save', expected_revision: profiles.read().revision,
        name: 'Bound project', display: projectConfig, bind_path: f.project });
    assert.equal(profile.bindings[0]?.root, f.project);
    assert.equal(profiles.readTarget({ kind: 'project', path: f.project }).display.theme, 'light');
    assert.ok(fs.existsSync(file('profiles')));
    assert.equal(displayForRender(root, { cwd: f.project }).theme, 'light');
    assert.equal(diagnosticSnapshot(service, { cwd: f.project }).draft.display.theme, 'light');
    assert.equal(displayForRender(root, {}).theme, 'dark');

    assert.equal(setLanguage(root, 'zh-CN', io).ui_language, 'zh-CN');
    assert.equal(readPreferences(root, io).ui_language, 'zh-CN');
    const keys = setEditorShortcuts(root, { save: 'Z' }, null, io);
    assert.deepEqual(readEditorShortcuts(root, io), keys);
    assert.deepEqual(fs.readdirSync(root), [PRODUCT_ROOT]);

    const oldDisplay = file('display', 'legacy');
    sampleFile(oldDisplay, jsonBytes(storageDisplay({ ...defaultDisplay(), theme: 'light' })));
    const migrated = state(file('display')), recreated = state(oldDisplay), effective = service.read();
    assert.equal(effective.display.theme, 'dark');
    assert.throws(() => service.saveDisplay(projectConfig, effective.revision), (error: unknown) =>
        error instanceof ConfigError && error.key === 'migration.conflict' && error.code === 'configuration_conflict');
    assert.deepEqual(state(oldDisplay), recreated);
    assert.deepEqual(state(file('display')), migrated);
    // A separate preference role remains writable.
    assert.equal(setLanguage(root, 'en', io).ui_language, 'en');
});

test('a display review becomes stale when an identical document moves to the new layout', t => {
    const f = fixture(t), original = jsonBytes(storageDisplay(defaultDisplay()));
    sampleFile(f.file('display', 'legacy'), original);
    const before = f.service.read();
    claimLayoutRoot(f.root, 'current');
    sampleFile(f.file('display'), original);
    const after = f.service.read();
    assert.deepEqual(before.display, after.display);
    assert.notEqual(before.revision, after.revision);
    assert.throws(() => f.service.saveDisplay({ ...before.display, theme: 'light' }, before.revision), (error: unknown) =>
        error instanceof ConfigError && error.key === 'errors.service.status_line_configuration_changed_while_the_editor');
    assert.deepEqual(fs.readFileSync(f.file('display')), original);
    assert.deepEqual(fs.readFileSync(f.file('display', 'legacy')), original);
});

test('an unverified layout leaves host rendering silent', async t => {
    const f = fixture(t);
    f.current();
    const marker = f.file('layout');
    fs.writeFileSync(marker, 'bad layout\n');
    const before = state(marker), input = JSON.stringify({ cwd: f.project, session_id: 'statusline-session' });
    for (const rows of [false, true])
        assert.equal(await render(() => input, { configDir: f.root }, rows, '80'), '');
    assert.deepEqual(state(marker), before);
    assert.deepEqual(fs.readdirSync(join(f.root, PRODUCT_ROOT)), ['layout.json']);
});

test('[both-layouts-export] export protects each layout and preserves bytes and modes', t => {
    const f = fixture(t), target = f.file('shortcuts');
    const oldDisplay = f.file('display', 'legacy'), oldBackup = join(f.file('backups', 'legacy'), 'existing.before');
    const newBackup = join(f.file('backups'), 'existing.before');
    const raw = Buffer.from('fixture bytes\r\n');
    for (const path of [target, oldDisplay, oldBackup, newBackup]) sampleFile(path, raw);
    const alias = join(f.scratch, 'bound layouts through alias');
    fs.symlinkSync(dirname(target), alias, 'junction');
    const alternate = join(alias, 'shortcuts.json');
    for (const path of [target, oldDisplay, oldBackup, newBackup, alternate]) {
        const prior = state(path);
        const protectedTarget = (error: unknown) =>
            error instanceof ConfigError && error.key === 'errors.transfer.export_protected_target';
        assert.throws(() => preflightExport(path, f.root, true), protectedTarget);
        assert.throws(() => exportBytes(path, Buffer.from('changed'), f.root, true), protectedTarget);
        assert.deepEqual(state(path), prior);
    }
    const missing = join(f.root, PRODUCT_ROOT, 'spare.json');
    assert.throws(() => exportBytes(missing, raw, f.root), ConfigError);
    assert.equal(fs.existsSync(missing), false);
    const result = shortcutCommand(['check', target, '--json'], f.root, f.io, 'en');
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).error.localization.key, 'shortcuts.cli-protected-path');
    const portable = join(f.scratch, 'portable & sample.json');
    assert.equal(exportBytes(portable, raw, f.root), portable);
    assert.deepEqual(fs.readFileSync(portable), raw);
});

test('a reviewed preference repair backs up the active file using its historical logical name', t => {
    const f = fixture(t);
    f.current();
    const path = f.file('native-editor'), bad = Buffer.from('damaged preference\n');
    sampleFile(path, bad);
    const context = installContext(f.root, f.launch, null, f.io, () => assert.fail('Unexpected host operation'));
    const before = state(path);
    const preview = repairPreference(context, { kind: 'native-editor' }).map(row => renderMessage(row)).join('\n');
    assert.ok(preview.includes(path));
    const expectedRevision = /--expected-revision ([a-f0-9]{64}) --yes\b/u.exec(preview)?.[1];
    assert.ok(expectedRevision);
    assert.deepEqual(state(path), before);
    assert.equal(fs.existsSync(f.file('backups')), false);

    repairPreference(context, { kind: 'native-editor', expectedRevision });
    const [directory] = fs.readdirSync(f.file('backups'));
    assert.ok(directory);
    const backup = join(f.file('backups'), directory);
    assert.deepEqual(fs.readFileSync(join(backup, FILE_RULES['native-editor'].path + '.before')), bad);
    assert.deepEqual(JSON.parse(fs.readFileSync(join(backup, 'metadata.json'), 'utf8')).artifacts, [{ path, state: 'before' }]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path, 'utf8')), { schema_version: 1, native_editor: false });
    assert.equal(fs.existsSync(f.file('native-editor', 'legacy')), false);
});

test('owned uninstall evidence remains readable from either original backup root', t => {
    for (const layout of ['legacy', 'current'] as const) {
        const f = fixture(t);
        if (layout === 'current') f.current();
        const binding = f.file('binding', layout), name = FILE_RULES.binding.path;
        const raw = jsonBytes({ owner: 'claude-code-statusline', schema_version: 1, backend_version: '3.18.0', launch: f.launch });
        const directory = f.io.backup(f.root, 'uninstall', [artifact(binding, raw, name)]);
        assert.ok(fs.existsSync(join(directory, name + '.before')));
        if (layout === 'legacy') claimLayoutRoot(f.root, 'current');
        assert.equal(hasOwnedUninstallBackup(f.root), true);
    }
});
