import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { posix, win32 } from 'node:path';

export const LEGACY_VALIDATION_LOCATIONS = {
    'statusline-native': { ts5097: 116, locations_sha256: '23bca5962d06731f3cd34e8af74e6faae63cf70f6b9d79d5fd5af3c608f7af01' },
    'statusline-runtime': { ts5097: 11, locations_sha256: '9f2149da96be212b5e45c579b27f1c3b5db06aba2e4909c0d410d63e6d6f7d6d' },
} as const;

type Plugin = keyof typeof LEGACY_VALIDATION_LOCATIONS;
type Command = { code: number | null; stdout: string };
type Location = [file: string, position: string];
const IMPORT_WARNING = "error TS5097: An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is enabled.";
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function object(value: unknown): Record<string, unknown> {
    assert(value && typeof value === 'object' && !Array.isArray(value), 'Invalid historical validator record');
    return value as Record<string, unknown>;
}

function checkDirectoryReview(value: unknown): void {
    // Submission-readiness findings are separate from the manifest and hook
    // diagnostics that determine the local validator's exit status.
    const review = object(value);
    assert.equal(review.failure, null, 'Historical directory review failed');
    assert.deepEqual(review.undecided, [], 'Historical directory review has unexpected findings');
    assert(Array.isArray(review.findings), 'Invalid historical directory review');
    const findings = review.findings.map(value => {
        const row = object(value);
        assert(typeof row.code === 'string', 'Invalid historical directory finding');
        return [row.code, row.severity, row.blocking, row.hold, row.file, row.field, row.message] as const;
    }).sort(([a], [b]) => order(a, b));
    assert.deepEqual(findings, [
        ['ICON_MISSING', 'warning', false, false, '.claude-plugin/plugin.json', 'icon',
            'No icon found in the plugin. The validator looked for `icon` in plugin.json and for a file at ' +
            '.claude-plugin/icon.png or .svg, assets/icon.png or .svg, or a similar path.'],
        ['README_MISSING', 'error', true, false, 'README.md', '',
            "This plugin has no README.md. People who install it and the directory's automated review read the README to learn " +
            'what it does; the first line of a README in the plugin folder also stands in as the listing summary when plugin.json has no description.'],
    ], 'Unexpected historical directory finding');
}

export function verifyLegacyValidation(name: Plugin, configDir: string, market: Command, strict: Command, ordinary: Command) {
    assert(Object.hasOwn(LEGACY_VALIDATION_LOCATIONS, name), 'Unknown historical plugin');
    assert.equal(market.code, 0, 'Historical marketplace failed strict validation');
    assert.equal(strict.code, 1, 'Expected the historical local plugin strict rejection');
    assert.equal(ordinary.code, 0, 'Historical local plugin failed ordinary validation');
    const paths = configDir.startsWith('/') ? posix : win32;
    function absolute(value: unknown): string {
        assert(typeof value === 'string' && paths.isAbsolute(value) && !/[\0\r\n]/u.test(value)
            && (paths === win32 ? paths.parse(value).root.length > 2 : !value.includes('\\'))
            && !value.split(paths === win32 ? /[\\/]/u : '/').some(part => part === '.' || part === '..'),
        'Expected an absolute, canonical historical validator path');
        return paths.normalize(value);
    }
    const marketplace = paths.join(absolute(configDir), name);
    const plugin = paths.join(marketplace, 'plugins', name);
    const hooks = paths.join(plugin, 'hooks', 'hooks.json');

    function report(command: Command, kind: 'marketplace' | 'plugin', strictMode: boolean, success: boolean): Location[] {
        const root = kind === 'marketplace' ? marketplace : plugin;
        const target = paths.join(root, '.claude-plugin', kind + '.json');
        const data = object(JSON.parse(command.stdout));
        const manifest = object(data.manifest);
        assert(paths.relative(target, absolute(data.target)) === '' && paths.relative(target, absolute(manifest.file)) === '',
            'Historical validation target differs from the owned manifest');
        assert.equal(manifest.type, kind, 'Historical manifest type differs');
        assert.equal(data.strict, strictMode, 'Historical validation strictness differs');
        assert.equal(data.success, success, 'Historical validation outcome differs');
        assert.deepEqual(manifest.errors, [], 'Historical manifest has errors');
        assert.deepEqual(manifest.warnings, [], 'Historical manifest has warnings');
        if (data.errors !== undefined) assert.deepEqual(data.errors, [], 'Historical validation has errors');
        if (data.warnings !== undefined) assert.deepEqual(data.warnings, [], 'Historical validation has warnings');
        if (kind === 'marketplace') assert.equal(data.directory, null, 'Historical marketplace has a directory review');
        else checkDirectoryReview(data.directory);
        assert(Array.isArray(data.contents), 'Missing historical hook validation');
        const locations: Location[] = [];
        const files = new Set<string>();
        for (const value of data.contents) {
            const row = object(value);
            const relative = paths.relative(root, absolute(row.file));
            const file = relative.split(paths.sep).join('/');
            assert(file && file !== '..' && !file.startsWith('../') && !paths.isAbsolute(relative),
                'Historical hook path is outside the validated directory');
            assert(!files.has(file) && row.type === 'hooks', 'Unexpected or duplicate historical hook entry');
            files.add(file);
            assert.deepEqual(row.errors, [], 'Historical hook has errors');
            assert(Array.isArray(row.warnings), 'Missing historical hook warnings');
            for (const warning of row.warnings) {
                const diagnostic = object(warning);
                assert(kind === 'plugin' && file.endsWith('.ts') && diagnostic.code === null && diagnostic.message === IMPORT_WARNING
                    && typeof diagnostic.path === 'string' && /^line [1-9][0-9]*, column [1-9][0-9]*$/u.test(diagnostic.path),
                'Unexpected historical hook warning');
                locations.push([file, diagnostic.path]);
            }
        }
        assert(files.has(paths.relative(root, hooks).split(paths.sep).join('/')), 'Missing historical hook manifest validation');
        return locations.sort(([fileA, posA], [fileB, posB]) => order(fileA, fileB) || order(posA, posB));
    }

    report(market, 'marketplace', true, true);
    const rejected = report(strict, 'plugin', true, false);
    const accepted = report(ordinary, 'plugin', false, true);
    assert.deepEqual(rejected, accepted, 'Strict and ordinary historical warnings differ');
    const locations_sha256 = createHash('sha256').update(JSON.stringify(accepted), 'utf8').digest('hex');
    const expected = LEGACY_VALIDATION_LOCATIONS[name];
    assert.equal(accepted.length, expected.ts5097, 'Historical TS5097 count differs from the pinned release');
    assert.equal(locations_sha256, expected.locations_sha256, 'Historical TS5097 locations differ from the pinned release');
    return { name, marketplace_exit: market.code, strict_exit: strict.code, ordinary_exit: ordinary.code,
        ts5097: accepted.length, locations_sha256 };
}
