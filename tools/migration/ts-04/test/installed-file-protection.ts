import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { FEATURE_FILENAME, NATIVE_FILENAME, RUNTIME_FILENAME } from '@fbincon/statusline-core/config/backend-preferences';
import { layoutPath } from '@fbincon/statusline-cli/config/layout';
import { invokeInstalled, runInstalled, type InstalledCommandFixture } from '../../../acceptance/installed-commands.js';

function snapshot(directory: string, excluded: readonly string[] = []) {
    const entries = new Map<string, { mode: number; bytes: Buffer | null }>();
    function visit(path: string): void {
        if (excluded.includes(path)) return;
        const stat = fs.lstatSync(path);
        assert(stat.isDirectory() || stat.isFile(), 'Unexpected fixture entry: ' + path);
        entries.set(path, { mode: stat.mode & 0o777, bytes: stat.isFile() ? fs.readFileSync(path) : null });
        if (stat.isDirectory()) for (const name of fs.readdirSync(path)) visit(join(path, name));
    }
    visit(directory);
    return entries;
}

function requireStatus(result: ReturnType<typeof invokeInstalled>, status: number) {
    assert.equal(result.error, undefined);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result;
}

export function installedWriteProtection(fixture: InstalledCommandFixture & { bin: string }, config: string, profile: string) {
    const home = join(fixture.temporary, 'write protection home');
    const backups = [join(config, 'backups/statusline'), layoutPath(config, 'backups/statusline')];
    const fixtureBackups = [...new Set(backups)].map(path => join(path, 'protected-export-fixture'));
    const runtime = join(fixture.temporary, 'external runtime 中文');
    for (const directory of [home, ...fixtureBackups, runtime]) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (const backup of fixtureBackups)
        fs.writeFileSync(join(backup, 'settings.json.before'), '{"env":{"KEEP":"original snapshot"}}\n', { mode: 0o600 });
    const initial = [config, home, runtime].map(directory => snapshot(directory));
    const cwdEntries = fs.readdirSync(fixture.directory).sort();
    const environment: NodeJS.ProcessEnv = { HOME: home, USERPROFILE: home };
    const command = (args: string[], env = environment) => invokeInstalled(fixture, ['--language', 'en', ...args], config, '', env);

    // An explicit empty path must leave the selected, default and working directories untouched.
    for (const option of [['--config-dir='], ['--config-dir', '   ']]) {
        const rejected = requireStatus(command(['config', ...option, 'language', 'set', 'zh-CN']), 2);
        assert.match(rejected.stderr, /--config-dir.*requires.*(?:value|path)/u);
    }
    assert.deepEqual([config, home, runtime].map(directory => snapshot(directory)), initial);
    assert.deepEqual(fs.readdirSync(fixture.directory).sort(), cwdEntries);

    requireStatus(command(['config', 'language', 'set', 'zh-CN'], { ...environment, CLAUDE_CONFIG_DIR: '  \t  ' }), 0);
    assert.equal(JSON.parse(fs.readFileSync(join(home, '.claude', 'statusline-ui.json'), 'utf8')).ui_language, 'zh-CN');
    assert.deepEqual(snapshot(config), initial[0]);
    assert.deepEqual(fs.readdirSync(fixture.directory).sort(), cwdEntries);
    const homeAfterFallback = snapshot(home);

    for (const backup of fixtureBackups) {
        const existing = join(backup, 'settings.json.before');
        for (const action of [['export'], ['profile', 'export', profile]]) {
            const rejected = requireStatus(command(['config', '--config-dir', config, ...action, existing, '--overwrite']), 2);
            assert.match(rejected.stderr, /live configuration or an owned resource/u);
        }
        const shortcut = requireStatus(command(['config', '--config-dir', config, 'shortcuts', 'export', existing, '--overwrite', '--json']), 2);
        assert.equal(shortcut.stderr, '');
        assert.match(JSON.parse(shortcut.stdout).error.localization.key, /^(?:shortcuts\.cli-protected-path|errors\.transfer\.export_protected_target)$/u);
    }

    const externalTarget = join(runtime, 'would-be-export.json');
    const external = requireStatus(command(['config', 'export', externalTarget, '--overwrite'],
        { ...environment, CLAUDE_STATUSLINE_RUNTIME_DIR: runtime }), 2);
    assert.match(external.stderr, /live configuration or an owned resource/u);
    const launcher = fixture.bin + (process.platform === 'win32' ? '.cmd' : '');
    const launcherState = () => ({ mode: fs.lstatSync(launcher).mode, bytes: fs.readFileSync(launcher) });
    const beforeExport = launcherState();
    const toLauncher = requireStatus(command(['config', 'export', launcher, '--overwrite']), 2);
    assert.match(toLauncher.stderr, /live configuration or an owned resource/u);
    assert.deepEqual(launcherState(), beforeExport);
    assert.deepEqual(snapshot(config), initial[0]);
    assert.deepEqual(snapshot(home), homeAfterFallback);
    assert.deepEqual(snapshot(runtime), initial[2]);
    assert.deepEqual(fs.readdirSync(fixture.directory).sort(), cwdEntries);

    return {
        explicit_blank_refusals: 2,
        blank_environment_selected_default: true,
        protected_backup_exports_refused: 3,
        current_backup_exports_refused: fixtureBackups.length > 1 ? 3 : 0,
        external_runtime_export_refused: true,
        npm_launcher_export_refused: true,
        preserved_bytes_and_modes: true,
    };
}

function confirmNativeRepair(fixture: InstalledCommandFixture, config: string, expectedPreview: RegExp): Buffer {
    const repair = ['--language', 'en', 'recover', '--config-dir', config, '--repair-preference', 'native-editor'];
    const path = layoutPath(config, NATIVE_FILENAME);
    const before = snapshot(config);
    const backupRoot = layoutPath(config, 'backups/statusline');
    const knownBackups = new Set(fs.readdirSync(backupRoot));
    const preview = runInstalled(fixture, [...repair, '--dry-run'], config);
    assert.ok(preview.includes(path), preview);
    assert.ok(preview.includes(backupRoot), preview);
    assert.match(preview, expectedPreview);
    const revision = /--expected-revision ([a-f0-9]{64})\b/u.exec(preview)?.[1];
    assert.ok(revision, preview);
    assert.match(preview, /--yes\b/u);
    assert.deepEqual(snapshot(config), before);

    const applied = runInstalled(fixture, [...repair, '--expected-revision', revision, '--yes'], config);
    const backups = fs.readdirSync(backupRoot).filter(name => !knownBackups.has(name));
    assert.equal(backups.length, 1);
    const backup = join(backupRoot, backups[0]!);
    const saved = join(backup, NATIVE_FILENAME + '.before');
    assert.ok(applied.includes(path) && applied.includes(backup), applied);
    assert.deepEqual(fs.readFileSync(saved), before.get(path)?.bytes);
    if (process.platform !== 'win32') {
        assert.equal(fs.statSync(saved).mode & 0o777, 0o600);
        assert.equal(fs.statSync(path).mode & 0o777, 0o600);
    }
    before.delete(path);
    assert.deepEqual(snapshot(config, [path, backup]), before);
    return fs.readFileSync(path);
}

export function installedPreferenceRepair(fixture: InstalledCommandFixture, config: string) {
    const native = layoutPath(config, NATIVE_FILENAME);
    const command = (args: string[]) => invokeInstalled(fixture, ['--language', 'en', ...args, '--config-dir', config], config);
    const reinstall = ['install', '--force', '--no-native-editor'];
    const future = '{ "schema_version": 999, "native_editor": true, "future_field": "keep 中文" }\n';
    fs.writeFileSync(native, future, { mode: 0o600 });
    let before = snapshot(config);
    const unsupported = requireStatus(command(reinstall), 2);
    assert.match(unsupported.stderr, /newer.*schema 999/u);
    assert.ok(unsupported.stderr.includes(native), unsupported.stderr);
    const futureRepair = requireStatus(command(['recover', '--repair-preference', 'native-editor', '--dry-run']), 2);
    assert.match(futureRepair.stderr, /newer.*schema 999/u);
    assert.deepEqual(snapshot(config), before);

    fs.writeFileSync(native, '{"schema_version":1,"native_editor":', { mode: 0o600 });
    before = snapshot(config);
    const damaged = requireStatus(command(reinstall), 2);
    assert.match(damaged.stderr, /damaged.*--repair-preference native-editor/u);
    const diagnosis = requireStatus(command(['doctor']), 1);
    const problem = diagnosis.stdout.split(/\r?\n/u).find(line => line.includes(native) && line.includes('--repair-preference native-editor'));
    assert.match(problem ?? '', /damaged/u, diagnosis.stdout);
    assert.deepEqual(snapshot(config), before);
    const repaired = confirmNativeRepair(fixture, config, /"native_editor"\s*:\s*false/u);
    assert.deepEqual(JSON.parse(repaired.toString('utf8')), { schema_version: 1, native_editor: false });

    let permissions = null;
    if (process.platform !== 'win32') {
        const feature = layoutPath(config, FEATURE_FILENAME);
        fs.writeFileSync(feature, '{"schema_version":1,"experimental_slash_tui":false}\n', { mode: 0o600 });
        // Give mode-only repair an input whose byte representation differs from canonical JSON.
        const nativeBytes = Buffer.from('{ "schema_version":1, "native_editor":false }\r\n');
        fs.writeFileSync(native, nativeBytes);
        const preferences = [feature, native, layoutPath(config, RUNTIME_FILENAME)];
        for (const path of preferences) fs.chmodSync(path, 0o644);
        const unchanged = snapshot(config);
        const modeDiagnosis = requireStatus(command(['doctor']), 1);
        for (const path of preferences) {
            const row = modeDiagnosis.stdout.split(/\r?\n/u).find(line => line.includes(path) && line.includes('0644') && line.includes('0600'));
            assert.ok(row, modeDiagnosis.stdout);
        }
        const blocked = requireStatus(command(['install']), 2);
        assert.match(blocked.stderr, /0644.*0600.*--repair-preference/u);
        assert.deepEqual(snapshot(config), unchanged);
        assert.deepEqual(confirmNativeRepair(fixture, config, /0644.*0600/u), nativeBytes);
        permissions = { diagnosed: preferences.length, reviewed_mode: '0600', preserved_bytes: true };
    }
    return {
        future_preferences_preserved: true,
        damaged_preferences_preserved_until_confirmation: true,
        reviewed_content_saved: true,
        backup_verified: true,
        permissions,
    };
}

export function installedSkillRepair(fixture: InstalledCommandFixture, config: string) {
    const args = ['--language', 'en', 'install', '--config-dir', config];
    const skill = 'skills/statusline-config/SKILL.md', path = join(config, skill);
    const original = fs.readFileSync(path);
    const backupRoot = layoutPath(config, 'backups/statusline');
    const knownBackups = new Set(fs.readdirSync(backupRoot));
    const preview = () => {
        const before = snapshot(config);
        const output = runInstalled(fixture, [...args, '--dry-run'], config);
        assert(output.includes(path), 'Preview did not identify the changed skill: ' + output);
        const revision = /^Reviewed revision · ([a-f0-9]{64})\r?$/mu.exec(output)?.[1];
        assert(revision, 'Preview did not provide a review revision: ' + output);
        assert.deepEqual(snapshot(config), before);
        return revision;
    };

    fs.appendFileSync(path, '\nOld owned skill text.\n');
    const stale = preview();
    fs.appendFileSync(path, '\nChanged after review.\n');
    const current = snapshot(config);
    requireStatus(invokeInstalled(fixture, [...args, '--expected-revision', stale], config), 2);
    assert.deepEqual(snapshot(config), current);

    const revision = preview();
    assert.notEqual(revision, stale);
    runInstalled(fixture, [...args, '--expected-revision', revision], config);
    const added = fs.readdirSync(backupRoot).filter(name => !knownBackups.has(name));
    assert.equal(added.length, 1);
    const backup = join(backupRoot, added[0]!);
    const metadata = JSON.parse(fs.readFileSync(join(backup, 'metadata.json'), 'utf8'));
    assert.deepEqual(metadata.artifacts, [{ path, state: 'before' }]);
    assert.deepEqual(fs.readFileSync(join(backup, skill + '.before')), current.get(path)?.bytes);
    assert.deepEqual(fs.readFileSync(path), original);
    assert.equal(fs.statSync(path).mode & 0o777, current.get(path)?.mode);
    current.delete(path);
    assert.deepEqual(snapshot(config, [path, backup]), current);
    return { skill_previewed: true, stale_revision_refused: true, exact_before_image: true, only_reviewed_file_changed: true };
}
