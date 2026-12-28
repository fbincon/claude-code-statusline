import assert from 'node:assert/strict';
import test from 'node:test';
import { EDITOR_SHORTCUTS_FILENAME } from '../src/contracts/ui.js';
import { INSTALLATION_PREFERENCE_KINDS, INSTALLATION_PREFERENCE_SCHEMAS } from '../src/config/backend-preferences.js';
import { FILE_FORMATS, FILE_ROLES, FILE_RULES, fileRule, transactionFile } from '../src/config/file-rules.js';
import { CONFIG_FORMATS, PACKAGE_COMPATIBILITY } from '../src/management/compatibility.js';

test('storage roles describe unique portable paths and bounded, explicit write policies', () => {
    const locations = new Set<string>();
    const legacy = new Set(['statusline_runtime', 'slash_tui', 'statusline_usage_v2', 'statusline_state.json', 'git_cache']);
    const host = new Set(['installed_plugins.json', 'known_marketplaces.json']);
    for (const role of FILE_ROLES) {
        const rule = fileRule(role);
        assert.match(role, /^[a-z][a-z0-9-]*$/u);
        const key = rule.root + '/' + rule.path.toLowerCase();
        assert(!locations.has(key), key);
        locations.add(key);
        for (const segment of rule.path.split('/')) {
            if (!legacy.has(segment) && !(rule.owner === 'claude' && host.has(segment)))
                assert.match(segment, /^\.?[a-z][a-z0-9-]*(?:\.[a-z0-9]+)?$/u, role);
        }
        assert.ok(Object.hasOwn(FILE_FORMATS, rule.format));
        assert(Number.isSafeInteger(rule.maxBytes));
        if (rule.write === 'lock') assert.equal(rule.maxBytes, 0);
        else assert(rule.maxBytes > 0);
        if (rule.watch) assert(rule.root === 'config' && !rule.tree && rule.write === 'transaction');
        if (rule.root !== 'config' || rule.tree || rule.write !== 'transaction')
            assert.equal(transactionFile(rule.path), undefined, role);
        else assert.equal(transactionFile(rule.path), rule);
    }
    assert.equal(FILE_RULES.settings.owner, 'claude');
    assert.equal(FILE_RULES['npm-manifest'].owner, 'npm');
    assert.equal(FILE_RULES['legacy-usage'].write, 'read-only');
    assert.equal(FILE_RULES.shortcuts.path, EDITOR_SHORTCUTS_FILENAME);
});

test('package review keeps the independent preference read ranges and historical snapshot membership', () => {
    for (const role of INSTALLATION_PREFERENCE_KINDS) {
        const rule = FILE_RULES[role], schemas = INSTALLATION_PREFERENCE_SCHEMAS[role];
        assert.equal(rule.lifecycle, 'preference');
        assert.deepEqual(PACKAGE_COMPATIBILITY.read[CONFIG_FORMATS[rule.path]], [schemas[0], schemas.at(-1)]);
    }
    for (const path of Object.keys(CONFIG_FORMATS)) assert.equal(transactionFile(path)?.owner, 'product');
    assert(!Object.hasOwn(CONFIG_FORMATS, EDITOR_SHORTCUTS_FILENAME), 'older snapshots require the exact key set');
});
