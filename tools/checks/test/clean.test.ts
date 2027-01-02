import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { repoRoot } from '../../migration/ts-03/common.js';

const OUTPUTS = ['packages/core/dist', 'packages/platform/dist', 'packages/cli/dist', 'packages/tui/dist', 'tools/testing/dist', 'dist/typescript', 'packages/renderer/out/compiled'];
const BUILD_INFO = 'cache/renderer.tsbuildinfo';

function put(root: string, name: string, text = name) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
}
function fixture(t: { after: (fn: () => void) => void }) {
    const root = mkdtempSync(join(tmpdir(), 'statusline clean '));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'tools/typescript'), { recursive: true });
    copyFileSync(join(repoRoot, 'tools/typescript/clean.mjs'), join(root, 'tools/typescript/clean.mjs'));
    mkdirSync(join(root, 'tools/checks'));
    copyFileSync(join(repoRoot, 'tools/checks/typescript-projects.ts'), join(root, 'tools/checks/typescript-projects.ts'));
    copyFileSync(join(repoRoot, 'tools/checks/compiler-cleanup.ts'), join(root, 'tools/checks/compiler-cleanup.ts'));
    link(join(repoRoot, 'node_modules/typescript'), join(root, 'node_modules/typescript'));
    const references = OUTPUTS.map((output, index) => {
        const path = `tools/typescript/fixture-${index}.json`;
        put(root, path, JSON.stringify({
            files: ['fixture.ts'], compilerOptions: { rootDir: '../..', outDir: '../../' + output, composite: true,
                ...(output.includes('renderer') ? { tsBuildInfoFile: '../../' + BUILD_INFO } : {}) },
        }));
        return { path };
    });
    put(root, 'tools/typescript/fixture.ts', 'export {};');
    put(root, 'tsconfig.json', JSON.stringify({ files: [], references }));
    return root;
}
function run(root: string, ...args: string[]) {
    return spawnSync(process.execPath, [join(root, 'tools/typescript/clean.mjs'), ...args], { cwd: tmpdir(), encoding: 'utf8' });
}
function link(target: string, path: string) {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
}

function formerOutput(root: string, path: string) {
    put(root, path);
    put(root, path + '.map', JSON.stringify({
        version: 3, file: posix.basename(path), sources: [posix.relative(posix.dirname(path), 'packages/core/test/former.ts')],
    }));
}

test('clean previews and removes all compiled outputs, including orphaned files, while retaining sources and evidence', t => {
    const root = fixture(t);
    const retained = ['packages/core/src/current.ts', 'tools/testing/oracle.ts', 'tools/build/pack.ts', 'archive/python/source.py', 'dist/validation/report.json', 'dist/releases/package.tgz', 'dist/other-output/result.json', '.local-roadmap/notes.md', 'node_modules/dependency/index.js'];
    for (const output of OUTPUTS) {
        formerOutput(root, output + '/src/deleted-source.js');
        put(root, output + '/tsconfig.tsbuildinfo', JSON.stringify({ version: '5.9.3', fileNames: [] }));
    }
    put(root, BUILD_INFO);
    for (const name of retained) put(root, name);
    const preview = run(root, '--dry-run');
    assert.equal(preview.status, 0, preview.stderr);
    for (const output of OUTPUTS) {
        assert(preview.stdout.includes('Would remove ' + output));
        assert.equal(readFileSync(join(root, output, 'src/deleted-source.js'), 'utf8'), output + '/src/deleted-source.js');
        assert(existsSync(join(root, output, 'tsconfig.tsbuildinfo')));
    }
    assert(preview.stdout.includes('Would remove ' + BUILD_INFO));
    assert.equal(readFileSync(join(root, BUILD_INFO), 'utf8'), BUILD_INFO);
    const cleaned = run(root);
    assert.equal(cleaned.status, 0, cleaned.stderr);
    for (const output of OUTPUTS) assert(!existsSync(join(root, output)), output);
    assert(!existsSync(join(root, BUILD_INFO)));
    for (const name of retained) assert.equal(readFileSync(join(root, name), 'utf8'), name);
    const repeated = run(root);
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.match(repeated.stdout, /No compiled outputs to clean/u);
});

test('clean rejects unknown arguments before deleting any output', t => {
    const root = fixture(t);
    put(root, 'packages/core/dist/keep.js');
    for (const args of [['--force'], ['--dry-run', '--force'], ['--dry-run', '--dry-run']]) {
        const result = run(root, ...args);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Usage:/u);
        assert(existsSync(join(root, 'packages/core/dist/keep.js')));
    }
});

test('clean rejects linked outputs and parent directories before removing any other output', t => {
    for (const path of ['dist/typescript', 'dist', 'packages/core/dist', 'packages/core']) {
        const root = fixture(t), outside = fixture(t);
        put(root, 'tools/testing/dist/keep.js');
        put(outside, 'typescript/protected.json');
        link(outside, join(root, path));
        for (const args of [[], ['--dry-run']]) {
            const result = run(root, ...args);
            assert.equal(result.status, 1);
            assert.match(result.stderr, /Refusing to follow a symbolic link/u);
            assert(existsSync(join(root, 'tools/testing/dist/keep.js')));
            assert.equal(readFileSync(join(outside, 'typescript/protected.json'), 'utf8'), 'typescript/protected.json');
        }
    }
});

test('clean unlinks nested build-output links without deleting their destinations', t => {
    const root = fixture(t), outside = fixture(t);
    put(outside, 'protected.json');
    link(outside, join(root, 'packages/core/dist/linked-dependency'));
    const result = run(root);
    assert.equal(result.status, 0, result.stderr);
    assert(!existsSync(join(root, 'packages/core/dist')));
    assert.equal(readFileSync(join(outside, 'protected.json'), 'utf8'), 'protected.json');
});

test('clean refuses unexpected files in output paths before deleting other compiled directories', t => {
    const root = fixture(t);
    put(root, 'packages/core/dist/keep.js');
    put(root, 'dist', 'unexpected file');
    const result = run(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Expected a directory in product path/u);
    assert(existsSync(join(root, 'packages/core/dist/keep.js')));
    assert.equal(readFileSync(join(root, 'dist'), 'utf8'), 'unexpected file');
});

test('clean refuses an output directory which contains tracked product files', t => {
    const root = fixture(t);
    put(root, 'packages/renderer/out/compiled/manual.js');
    formerOutput(root, 'packages/core/dist/keep.js');
    for (const args of [['init', '--quiet'], ['add', '--', 'packages/renderer/out/compiled/manual.js']]) {
        const git = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
        assert.equal(git.status, 0, git.stderr);
    }
    const result = run(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Refusing to clean protected product paths/u);
    assert(existsSync(join(root, 'packages/core/dist/keep.js')));
    assert.equal(readFileSync(join(root, 'packages/renderer/out/compiled/manual.js'), 'utf8'), 'packages/renderer/out/compiled/manual.js');
});

test('a broader configured output directory cannot remove an unrelated local release', t => {
    const root = fixture(t);
    put(root, 'tools/typescript/fixture-5.json', JSON.stringify({
        files: ['fixture.ts'], compilerOptions: { rootDir: '../..', outDir: '../../dist', composite: true },
    }));
    put(root, 'dist/releases/verified-candidate.tgz');
    formerOutput(root, 'packages/core/dist/keep.js');
    const result = run(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unrecognized data in a TypeScript output directory: dist\/releases\/verified-candidate\.tgz/u);
    assert(existsSync(join(root, 'packages/core/dist/keep.js')));
    assert.equal(readFileSync(join(root, 'dist/releases/verified-candidate.tgz'), 'utf8'), 'dist/releases/verified-candidate.tgz');
});
