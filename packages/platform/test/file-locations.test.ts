import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { FILE_ROLES, FILE_RULES, roleRelative } from '@fbincon/statusline-core/config/file-rules';
import { storageLocations, watchedFiles, exportProtection } from '../src/file-locations.js';

test('the selected roots resolve every product role, keeping installed and external state separate', () => {
    const config = resolve('fixture', 'config');
    const roots = { config, runtime: resolve('fixture', 'runtime'), cache: resolve('other', 'cache'),
        prefix: resolve('npm'), package: resolve('npm', 'package') };
    const paths = storageLocations(roots);
    assert.equal(paths.length, FILE_ROLES.length);
    const location = (role: typeof FILE_ROLES[number]) => paths.find(entry => entry.role === role)?.path;
    assert.equal(location('source-observations'), join(config, 'statusline_runtime/sources/observations'));
    assert.equal(location('turns'), join(roots.runtime, 'turns'));
    assert.equal(location('usage'), join(roots.cache, 'statusline_usage_v2'));
    assert.equal(location('npm-manifest'), join(roots.package, 'package.json'));
    assert.equal(location('prefix-lock'), join(roots.prefix, '.claude-statusline-install.lock'));
    const reserved = exportProtection(roots);
    for (const item of paths) assert(reserved.some(other => other.path === item.path && other.tree === item.rule.tree), item.role);
    assert(!reserved.some(item => item.path === config || item.path === join(config, 'sessions')));
    assert.equal(watchedFiles(config, 'sources').get(config)?.join(), FILE_RULES.sources.path);
    const settings = watchedFiles(config, 'settings');
    assert.deepEqual(new Set(settings.get(config)), new Set([FILE_RULES.settings.path, FILE_RULES.display.path, FILE_RULES.profiles.path]));
    assert.deepEqual(settings.get(join(config, 'statusline_runtime')), ['agent-row-route.json']);
    assert.deepEqual(settings.get(join(config, 'claude-statusline')), ['layout.json']);
    assert.equal(settings.size, 3);
});

test('current storage locations retain overrides and the legacy coordination lock', () => {
    const config = resolve('fixture', 'config'), external = resolve('fixture', 'runtime'),
        retained = resolve('fixture', 'retained runtime');
    const defaults = { config, runtime: config, cache: config, layout: 'current' as const };
    const overrides = { ...defaults, runtime: external, cache: external, runtimeOverride: true as const,
        legacyLocks: true, retainedRuntime: [retained] };
    const locations = (roots: typeof defaults) => new Map(storageLocations(roots).map(({ role, path }) => [role, path]));
    assert.equal(locations(defaults).get('display'), join(config, 'claude-statusline/config/display.json'));
    assert.equal(locations(defaults).get('turns'), join(config, 'claude-statusline/state/sessions/turns'));
    assert.equal(locations(defaults).get('usage'), join(config, 'claude-statusline/state/usage'));
    assert.equal(locations(overrides).get('usage'), join(external, 'statusline_usage_v2'));
    assert.equal(locations(overrides).get('config-lock'), join(config, FILE_RULES['config-lock'].path));

    const watches = watchedFiles(config, 'sources', 'current');
    assert.deepEqual(watches.get(join(config, 'claude-statusline')), ['layout.json']);
    assert.deepEqual(watches.get(join(config, 'claude-statusline/config')), ['sources.json']);
    const reserved = new Map(exportProtection(overrides).map(({ path, tree }) => [path, tree]));
    assert.equal(reserved.get(join(config, roleRelative('usage', 'legacy'))), true);
    assert.equal(reserved.get(join(config, roleRelative('usage', 'current'))), true);
    assert.equal(reserved.get(join(retained, FILE_RULES.usage.path)), true);
    assert.equal(reserved.get(join(external, FILE_RULES.usage.path)), true);
    assert.equal(reserved.has(join(config, 'statusline')), false);
});
