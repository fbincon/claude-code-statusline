import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILENAME, defaultDisplay, storageDisplay } from '@fbincon/statusline-core/config/display';
import { PROFILES_FILENAME } from '@fbincon/statusline-core/config/profiles';
import { PACKAGE_COMPATIBILITY, type PackageCompatibility } from '@fbincon/statusline-core/management/compatibility';
import { ProfileService } from '../src/config/profiles.js';
import { configurationBytes, reviewConfiguration } from '../src/management/configuration.js';
import { jsonBytes, setup } from './final-support.js';
import { configCommand } from '../src/config/commands.js';

const inherited = { text: null, foreground: null, background: null };
const style = { text: 'Session 👩🏽‍💻', foreground: 'ansi:171', background: '#341d48' };

test('CLI scope label fields share validation, preserve the visibility mode and reset individually', t => {
    const f = setup(t, true);
    const set = (key: string, value: string) => configCommand(['set', 'scope-label-' + key, value], f.service);
    for (const [key, value] of Object.entries(style)) set(key, value);
    const bytes = () => readFileSync(f.displayPath, 'utf8');
    const before = bytes();
    assert.equal(JSON.parse(before).schema_version, 19);
    assert.deepEqual(f.display().scope_label_style, style);
    assert.equal(f.display().scope_labels, 'when-subagents');
    assert.throws(() => set('foreground', 'red'));
    assert.throws(() => set('text', 'bad\nline'));
    assert.equal(bytes(), before);
    set('text', 'inherit');
    assert.deepEqual(f.display().scope_label_style, { ...style, text: null });
    set('foreground', 'inherit');
    set('background', 'inherit');
    assert.equal(JSON.parse(bytes()).schema_version, 17);
    assert.deepEqual(f.display().scope_label_style, inherited);
});

function reader(maximum: number): PackageCompatibility {
    return { ...PACKAGE_COMPATIBILITY, read: { ...PACKAGE_COMPATIBILITY.read, display: [1, maximum] } };
}

test('saving scope label styles upgrades both targets and inheritance restores each older schema', t => {
    const fixture = setup(t, true), profiles = new ProfileService(fixture.service, () => 'main-label');
    const user = { kind: 'user' } as const;
    const project = { kind: 'project', path: fixture.root } as const;
    const library = join(fixture.root, PROFILES_FILENAME);
    const display = defaultDisplay();
    const legacy = jsonBytes(storageDisplay(display));
    writeFileSync(fixture.displayPath, legacy, { mode: 0o600 });

    const original = profiles.readTarget(user);
    assert.deepEqual(original.display.scope_label_style, inherited);
    assert.deepEqual(readFileSync(fixture.displayPath), legacy);

    display.scope_label_style = { ...style };
    const saved = profiles.applyTarget({ display, host: original.host }, original.revision, user);
    const storedDefault = () => JSON.parse(readFileSync(fixture.displayPath, 'utf8'));
    assert.equal(storedDefault().schema_version, 19);
    assert.deepEqual(storedDefault().scope_label_style, style);
    assert.deepEqual(readFileSync(join(saved.backup_dir!, CONFIG_FILENAME + '.before')), legacy);

    display.formatting.icons = 'featured';
    profiles.mutate({
        action: 'save', name: 'Custom label', display, bind_path: fixture.root, expected_revision: profiles.read().revision,
    });
    const storedLibrary = () => JSON.parse(readFileSync(library, 'utf8'));
    assert.equal(storedLibrary().profiles[0].display.schema_version, 19);
    const bindings = storedLibrary().bindings;
    const projectRead = profiles.readTarget(project);
    assert.deepEqual(projectRead.display.scope_label_style, style);
    const exported = join(fixture.root, 'exported-profile.json');
    profiles.export(exported, 'Custom label', projectRead.display);
    assert.equal(JSON.parse(readFileSync(exported, 'utf8')).display.schema_version, 19);
    assert.deepEqual(profiles.import(exported).display, projectRead.display);
    assert.equal(storedDefault().formatting.icons, 'legacy');

    const files = [fixture.displayPath, library];
    const snapshot = () => files.map(path => ({ bytes: readFileSync(path), mode: statSync(path).mode }));
    const before = snapshot(), bytes = configurationBytes(fixture.root);
    assert.deepEqual(reviewConfiguration(bytes, reader(18)), {
        conflicts: [CONFIG_FILENAME, PROFILES_FILENAME], iconSchema: false, scopeLabelSchema: true, shortcutSchema: false,
    });
    assert.deepEqual(reviewConfiguration(bytes, reader(17)), {
        conflicts: [CONFIG_FILENAME, PROFILES_FILENAME], iconSchema: true, scopeLabelSchema: true, shortcutSchema: false,
    });
    assert.deepEqual(reviewConfiguration(bytes, PACKAGE_COMPATIBILITY).conflicts, []);
    assert.deepEqual(snapshot(), before);

    for (const target of [user, project]) {
        const current = profiles.readTarget(target);
        current.display.scope_label_style = { ...inherited };
        profiles.applyTarget({ display: current.display, host: current.host }, current.revision, target);
    }
    const storedProfile = storedLibrary().profiles[0].display;
    assert.equal(storedDefault().schema_version, 17);
    assert.equal(storedProfile.schema_version, 18);
    for (const stored of [storedDefault(), storedProfile]) assert(!Object.hasOwn(stored, 'scope_label_style'));
    assert.deepEqual(storedLibrary().bindings, bindings);
    assert.deepEqual(reviewConfiguration(configurationBytes(fixture.root), reader(18)).conflicts, []);
});

test('package review reports scope label and icon compatibility across unbound profiles', () => {
    const scoped = defaultDisplay(), icons = defaultDisplay();
    scoped.scope_label_style = { ...style };
    icons.formatting.icons = 'featured';
    const bytes = {
        [PROFILES_FILENAME]: jsonBytes({
            version: 1, bindings: [], profiles: [
                { id: 'icons', name: 'Icon preset', display: storageDisplay(icons) },
                { id: 'styled', name: 'Custom label', display: storageDisplay(scoped) },
            ],
        }),
    };
    assert.deepEqual(reviewConfiguration(bytes, reader(17)), {
        conflicts: [PROFILES_FILENAME], iconSchema: true, scopeLabelSchema: true, shortcutSchema: false,
    });
    assert.deepEqual(reviewConfiguration(bytes, reader(18)), {
        conflicts: [PROFILES_FILENAME], iconSchema: false, scopeLabelSchema: true, shortcutSchema: false,
    });
});
