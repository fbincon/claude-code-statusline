import { spawn } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { compilerLayout, expectedCompilerOutputs, productFileInfo, productPath, relativeProductPath } from './typescript-projects.ts';

const SOURCE_ARCHIVE_INDEX = '.candidate-source.json';
const SOURCE_EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

async function protectedFiles(root: string): Promise<Set<string>> {
    const paths = new Set<string>();
    if (lstatSync(join(root, '.git'), { throwIfNoEntry: false })) {
        const child = spawn('git', ['--no-optional-locks', 'ls-files', '--cached', '-z'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
        const closed = new Promise<number | null>(done => {
            child.once('error', () => done(null));
            child.once('close', done);
        });
        let pending = '';
        for await (const chunk of child.stdout.setEncoding('utf8')) {
            const names = (pending + chunk).split('\0');
            pending = names.pop()!;
            for (const name of names) paths.add(name);
        }
        if (await closed !== 0 || pending) throw new Error('Cannot verify the tracked files before cleaning compiler outputs');
    }
    if (productFileInfo(root, SOURCE_ARCHIVE_INDEX)?.isFile()) {
        const index = JSON.parse(readFileSync(join(root, SOURCE_ARCHIVE_INDEX), 'utf8'));
        if (index?.schema_version !== 1 || typeof index.files !== 'object' || !index.files || Array.isArray(index.files))
            throw new Error('Invalid source archive file inventory');
        for (const name of Object.keys(index.files)) {
            if (!productPath(name)) throw new Error('Invalid path in source archive file inventory');
            paths.add(name);
        }
    }
    return paths;
}

function formerOutput(root: string, file: string, directories: readonly string[]): boolean {
    if (!productFileInfo(root, file + '.map')?.isFile()) return false;
    let map: { version?: unknown; file?: unknown; sourceRoot?: unknown; sources?: unknown };
    try { map = JSON.parse(readFileSync(join(root, file + '.map'), 'utf8')); }
    catch (error) { if (error instanceof SyntaxError) return false; throw error; }
    const { version, sources, sourceRoot } = map ?? {};
    if (version !== 3 || map?.file !== basename(file) || !Array.isArray(sources) || !sources.length ||
        (sourceRoot !== undefined && typeof sourceRoot !== 'string')) return false;
    return sources.every(source => {
        if (typeof source !== 'string' || !SOURCE_EXTENSION.test(source)) return false;
        try {
            const name = relativeProductPath(root, resolve(root, dirname(file), sourceRoot ?? '', source));
            return directories.every(directory => !name.startsWith(directory + '/'));
        } catch { return false; }
    });
}

function isOldBuildInfo(root: string, name: string): boolean {
    if (!name.endsWith('.tsbuildinfo')) return false;
    let data;
    try { data = JSON.parse(readFileSync(join(root, name), 'utf8')); }
    catch (error) { if (error instanceof SyntaxError) return false; throw error; }
    return typeof data?.version === 'string' && (Array.isArray(data.fileNames) || Array.isArray(data.root));
}

function verifyDirectory(root: string, name: string, outputs: readonly string[], expected: ReadonlySet<string>) {
    const recognized = new Map<string, boolean>();
    function hasSourceMap(file: string): boolean {
        if (!recognized.has(file)) recognized.set(file, formerOutput(root, file, outputs));
        return recognized.get(file)!;
    }
    function visit(directory: string) {
        for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
            const path = `${directory}/${entry.name}`;
            if (entry.isDirectory()) { visit(path); continue; }
            // Unlink the entry itself. Its target is never part of this walk.
            if (entry.isSymbolicLink()) continue;
            if (entry.isFile() && (expected.has(path) || isOldBuildInfo(root, path))) continue;
            if (entry.isFile()) {
                const emitted = path.endsWith('.map') ? path.slice(0, -4) : path;
                const javascript = emitted.replace(/\.d\.([cm]?)ts$/u, '.$1js');
                if (/\.(?:[cm]?js|jsx|d\.[cm]?ts)$/u.test(emitted) && (hasSourceMap(emitted) || hasSourceMap(javascript))) continue;
            }
            throw new Error(`Unrecognized data in a TypeScript output directory: ${path}`);
        }
    }
    visit(name);
}

/** Verify tracked and generated paths before running any cleanup. */
export async function compilerCleanup(directory: string) {
    const { root, projects, outputs, buildFiles } = compilerLayout(directory);
    const protectedNames = await protectedFiles(root);
    const spelling = (path: string) => path.normalize('NFC').toLowerCase();
    const protectedPaths = new Set([...protectedNames].map(spelling));
    const protectedDirectories = new Set<string>();
    for (const name of protectedPaths) {
        let prefix = name;
        for (;;) {
            const end = prefix.lastIndexOf('/');
            if (end < 0) break;
            prefix = prefix.slice(0, end);
            protectedDirectories.add(prefix);
        }
    }
    const expected = expectedCompilerOutputs(root, projects);
    const targets: { name: string; directory: boolean }[] = [];
    for (const name of outputs) targets.push({ name, directory: true });
    for (const name of buildFiles) targets.push({ name, directory: false });
    const existing = targets.filter(({ name, directory }) => {
        const info = productFileInfo(root, name);
        if (!info) return false;
        if (directory ? !info.isDirectory() : !info.isFile()) throw new Error(`Expected a build output ${directory ? 'directory' : 'file'}: ${name}`);
        if (protectedPaths.has(spelling(name)) || protectedDirectories.has(spelling(name))) throw new Error(`Refusing to clean protected product paths: ${name}`);
        if (directory) verifyDirectory(root, name, outputs, expected);
        return true;
    });
    return { root, existing };
}
