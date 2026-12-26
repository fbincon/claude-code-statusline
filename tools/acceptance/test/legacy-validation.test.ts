import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import test from 'node:test';
import { verifyLegacyValidation } from '../version-management/legacy-validation.js';

const NAME = 'statusline-runtime';
const MESSAGE = "error TS5097: An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is enabled.";
const POSITIONS = [
    ['hooks/observe.ts', [
        'line 3, column 42', 'line 4, column 34', 'line 5, column 27', 'line 6, column 34',
        'line 7, column 22', 'line 8, column 41', 'line 9, column 30', 'line 10, column 25',
    ]],
    ['lib/costs.ts', ['line 3, column 23', 'line 5, column 28']],
    ['lib/queue.ts', ['line 2, column 76']],
] as const;
const EXPECTED = { name: NAME, marketplace_exit: 0, strict_exit: 1, ordinary_exit: 0, ts5097: 11,
    locations_sha256: '9f2149da96be212b5e45c579b27f1c3b5db06aba2e4909c0d410d63e6d6f7d6d' };

function fixture(paths: typeof win32, config: string) {
    type Warning = { code: string | null; message: string; path: string };
    const marketplace = paths.join(config, NAME);
    const plugin = paths.join(marketplace, 'plugins', NAME);
    const row = (file: string, warnings: Warning[] = []) => ({ file, type: 'hooks', errors: [] as string[], warnings });
    const hookManifest = () => row(paths.join(plugin, 'hooks', 'hooks.json'));
    const directory = () => ({ failure: null, undecided: [] as string[], findings: [
        { code: 'README_MISSING', severity: 'error', blocking: true, hold: false, file: 'README.md', field: '',
            message: "This plugin has no README.md. People who install it and the directory's automated review read the README to learn what it does; the first line of a README in the plugin folder also stands in as the listing summary when plugin.json has no description." },
        { code: 'ICON_MISSING', severity: 'warning', blocking: false, hold: false, file: '.claude-plugin/plugin.json', field: 'icon',
            message: 'No icon found in the plugin. The validator looked for `icon` in plugin.json and for a file at .claude-plugin/icon.png or .svg, assets/icon.png or .svg, or a similar path.' },
    ] });
    function report(kind: 'marketplace' | 'plugin', strict: boolean, success: boolean) {
        const target = paths.join(kind === 'plugin' ? plugin : marketplace, '.claude-plugin', kind + '.json');
        const contents = [hookManifest()];
        if (kind === 'plugin') for (const [file, locations] of POSITIONS)
            contents.push(row(paths.join(plugin, ...file.split('/')), locations.map(path => ({ code: null, message: MESSAGE, path }))));
        return { target, strict, success, contents, manifest: { file: target, type: kind, errors: [] as string[], warnings: [] as string[] },
            directory: kind === 'plugin' ? directory() : null };
    }
    const market = report('marketplace', true, true), strict = report('plugin', true, false), ordinary = report('plugin', false, true);
    const codes = { market: 0 as number | null, strict: 1 as number | null, ordinary: 0 as number | null };
    const verify = (root = config) => verifyLegacyValidation(NAME, root, { code: codes.market, stdout: JSON.stringify(market) },
        { code: codes.strict, stdout: JSON.stringify(strict) }, { code: codes.ordinary, stdout: JSON.stringify(ordinary) });
    return { market, strict, ordinary, codes, verify };
}

test('matches the known historical Runtime warnings on macOS and Windows independent of order', () => {
    const mac = fixture(posix, '/private/var/history/配置 &');
    mac.ordinary.contents.reverse();
    for (const row of mac.ordinary.contents) row.warnings.reverse();
    assert.deepEqual(mac.verify(), EXPECTED);
    const win = fixture(win32, 'X:\\History\\配置 &');
    win.ordinary.target = win.ordinary.target.replaceAll('\\', '/');
    assert.deepEqual(win.verify('x:\\history\\配置 &'), EXPECTED);
});

test('refuses invalid statuses, targets, diagnostics and changed positions', () => {
    const config = '/private/var/history/配置 &';
    const cases: [description: string, mutate: (sample: ReturnType<typeof fixture>) => void, error: RegExp][] = [
        ['marketplace exit', f => { f.codes.market = 1; }, /marketplace failed strict validation/u],
        ['missing strict exit', f => { f.codes.strict = null; }, /strict rejection/u],
        ['ordinary exit', f => { f.codes.ordinary = 1; }, /failed ordinary validation/u],
        ['wrong strict flag', f => { f.strict.strict = false; }, /strictness differs/u],
        ['wrong success flag', f => { f.strict.success = true; }, /outcome differs/u],
        ['wrong target', f => { f.market.target = f.ordinary.target; }, /target differs/u],
        ['case mismatch on POSIX', f => { f.ordinary.target = f.ordinary.target.replace('/history/', '/History/'); }, /target differs/u],
        ['mismatched manifest path', f => { f.strict.manifest.file = f.market.target; }, /target differs/u],
        ['wrong manifest type', f => { f.market.manifest.type = 'plugin'; }, /manifest type differs/u],
        ['missing hooks manifest', f => { f.market.contents.length = 0; }, /Missing historical hook manifest/u],
        ['wrong hook type', f => { f.ordinary.contents[1]!.type = 'agent'; }, /hook entry/u],
        ['warning in marketplace', f => { f.market.contents[0]!.warnings = f.strict.contents[1]!.warnings; }, /Unexpected historical hook warning/u],
        ['manifest warning', f => { f.strict.manifest.warnings.push('foreign warning'); }, /manifest has warnings/u],
        ['hook error', f => { f.ordinary.contents[1]!.errors.push('foreign error'); }, /hook has errors/u],
        ['outside target', f => { f.strict.contents[1]!.file = '/unrelated/observe.ts'; }, /outside the validated directory/u],
        ['path traversal', f => { f.strict.contents[1]!.file = f.strict.contents[1]!.file.replace('/hooks/', '/hooks/../hooks/'); }, /canonical historical validator path/u],
        ['non-TypeScript warning', f => { f.strict.contents[1]!.file += '.json'; }, /Unexpected historical hook warning/u],
        ['unexpected warning', f => { f.ordinary.contents[1]!.warnings[0]!.message += ' extra'; }, /Unexpected historical hook warning/u],
        ['unexpected position', f => { f.ordinary.contents[1]!.warnings[0]!.path = 'line 0, column 42'; }, /Unexpected historical hook warning/u],
        ['different positions', f => { f.ordinary.contents[1]!.warnings[0]!.path = 'line 3, column 43'; }, /warnings differ/u],
        ['different count', f => { for (const row of [f.strict, f.ordinary]) row.contents[1]!.warnings.pop(); }, /count differs/u],
        ['matching but unpinned positions', f => { for (const row of [f.strict, f.ordinary]) row.contents[1]!.warnings[0]!.path = 'line 3, column 43'; }, /locations differ/u],
        ['missing directory review', f => { f.ordinary.directory = null; }, /Invalid historical validator record/u],
        ['missing directory finding', f => { f.ordinary.directory!.findings.pop(); }, /Unexpected historical directory finding/u],
        ['wrong directory detail', f => { f.strict.directory!.findings[0]!.file = 'unrelated.md'; }, /Unexpected historical directory finding/u],
        ['unexpected directory finding', f => { f.ordinary.directory!.findings[0]!.code = 'UNKNOWN'; }, /Unexpected historical directory finding/u],
    ];
    for (const [label, mutate, expected] of cases) {
        const current = fixture(posix, config);
        mutate(current);
        assert.throws(() => current.verify(), expected, label);
    }
});
