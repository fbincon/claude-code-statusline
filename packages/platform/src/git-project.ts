import { lstatSync, realpathSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { which } from './commands.js';
import { isLinkOrReparse } from './files.js';
import { GitInvocation, gitEnvironmentInputs } from './git.js';
import { sha256 } from './hash.js';
import { nativeFunction } from './native.js';
import { readBoundedRegularFile } from './regular-file.js';

/** Metadata for rechecking an ordinary checkout previously confirmed by Git.
 * Unsupported layouts return null so the caller consults Git instead. */
const MAX_CONFIG_BYTES = 128 * 1024;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const SIMPLE_HEAD = /^ref: (refs\/heads\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*)$/iu;

type FileKind = 'file' | 'directory' | 'parent';
interface WatchedPath { path: string; kind: FileKind; optional: boolean; stamp: string }
export interface ProjectEvidence { oid: string; watched: WatchedPath[] }

/** A Node-only installation can still use an ordinary directory as the
 * reviewed project. Git markers (including worktree files and bare layouts),
 * discovery overrides or unreadable parents require an actual Git probe. */
export function outsideGitWorktree(cwd: string, env = process.env): boolean {
    if (!isAbsolute(cwd) || Object.keys(env).some(key =>
        /^GIT_(?:DIR|COMMON_DIR|WORK_TREE|OBJECT_DIRECTORY|INDEX_FILE|CONFIG_PARAMETERS|CONFIG)$/iu.test(key))) return false;
    try {
        const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
        let path = realpathSync.native(cwd);
        if (path !== cwd || !lstatSync(path).isDirectory()) return false;
        for (let depth = 0; depth < 64; depth++) {
            if (exists(join(path, '.git')) || exists(join(path, 'HEAD')) &&
                (exists(join(path, 'objects')) || exists(join(path, 'refs')) || exists(join(path, 'commondir')))) return false;
            const parent = dirname(path);
            if (parent === path) return true;
            path = parent;
        }
    } catch { /* An unknown checkout must not supply project identity. */ }
    return false;
}

/** An ordinary checkout replaces .git/HEAD when the branch changes.
 * Use that signal only to bring a display refresh forward. Neither the
 * contents nor the identity of a branch can be inferred from it. */
export function gitHeadMarker(cwd: string, env = process.env): string | undefined {
    try {
        if (!localPaths()(cwd) || Object.keys(env).some(key => /^GIT_(?:DIR|WORK_TREE|COMMON_DIR)$/iu.test(key))) return;
        const directory = join(cwd, '.git');
        const root = fileStamp(directory, 'parent');
        const head = fileStamp(join(directory, 'HEAD'), 'file');
        return sha256(root + ':' + head);
    } catch { return; }
}

/** Detect an index replacement or lock transition during full status. This
 * is local to one background attempt and is never used to trust a result. */
export function gitIndexMarker(cwd: string): string | undefined {
    try {
        const directory = join(cwd, '.git');
        return [fileStamp(directory, 'parent'), fileStamp(join(directory, 'index'), 'file', true),
            fileStamp(join(directory, 'index.lock'), 'file', true)].join(':');
    } catch { return; }
}

function localPaths() {
    const drives = new Map<string, boolean>();
    return (path: string): boolean => {
        if (!isAbsolute(path)) return false;
        if (process.platform !== 'win32') return !path.startsWith('//');
        if (!/^[a-z]:[\\/]/iu.test(path)) return false;
        const drive = parse(resolve(path)).root;
        if (!/^[a-z]:\\$/iu.test(drive)) return false;
        let local = drives.get(drive);
        if (local === undefined) {
            try { local = nativeFunction('kernel32.dll', 'uint32_t GetDriveTypeW(const char16_t *root)')(drive) === 3; }
            catch { local = false; }
            drives.set(drive, local);
        }
        return local;
    };
}

function fileStamp(path: string, kind: FileKind, optional = false): string {
    try {
        const s = lstatSync(path, { bigint: true });
        if ((kind === 'file' ? !s.isFile() : !s.isDirectory()) || !s.ino || !s.dev || isLinkOrReparse(path, s))
            throw new Error('Unsupported project path');
        const identity = [s.dev, s.ino, s.birthtimeNs, s.mode, s.uid, s.gid];
        // A sibling file appearing under HOME or the project is not a
        // checkout change. Each relevant child is checked independently.
        if (kind !== 'parent') identity.push(s.size, s.mtimeNs, s.ctimeNs);
        return identity.join('/');
    } catch (error) {
        if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return '';
        throw error;
    }
}

/** The direct Windows spawn of "git" tries .com and .exe in each folder,
 * independently of PATHEXT. Shell suffixes such as git.exe.CMD are unrelated.
 * Leave alternate executables and ambiguous paths to the live probe.
 * https://github.com/libuv/libuv/blob/v1.x/src/win/process.c */
function windowsGit(path: string): string | null {
    for (const folder of path.split(delimiter)) {
        if (!folder) continue;
        if (lstatSync(join(folder, 'git.com'), { throwIfNoEntry: false })) return null;
        const executable = join(folder, 'git.exe');
        const entry = lstatSync(executable, { throwIfNoEntry: false });
        if (entry) return entry.isFile() ? executable : null;
    }
    return null;
}

export function configurationInputs(cwd: string, env = process.env) {
    const entries = gitEnvironmentInputs(env);
    const windows = process.platform === 'win32';
    const local = localPaths();
    if (!local(cwd)) return null;
    const effective = Object.fromEntries(Object.entries(env).map(([key, value]) => [windows ? key.toUpperCase() : key, value]));
    // Let unfamiliar Git environments use the live probe. In particular,
    // overrides of discovery, object directories or config includes can route
    // outside the worktree checked below.
    for (const [key, value] of entries) {
        if (!/^GIT_/iu.test(key)) continue;
        if (/^GIT_CONFIG_KEY_\d+$/iu.test(key)) {
            if (!/^(credential|http|user)\./iu.test(value ?? '')) return null;
        } else if (!/^GIT_(?:CONFIG_(?:COUNT|GLOBAL|SYSTEM|NOSYSTEM|VALUE_\d+)|PAGER|OPTIONAL_LOCKS|TERMINAL_PROMPT|TRACE2?(?:_[A-Z0-9]+)*)$/iu.test(key))
            return null;
    }
    for (const name of ['GIT_CONFIG_SYSTEM', 'GIT_CONFIG_GLOBAL', 'XDG_CONFIG_HOME', 'HOME', 'USERPROFILE']) {
        const value = effective[name];
        if (value && !local(value)) return null;
    }
    if ((effective.PATH ?? '').split(delimiter).some(path => path && !local(path))) return null;
    // Resolve the executable as seen by the renderer. Also watch executables
    // next to the launched process on Windows, where the current directory can
    // take precedence over PATH.
    try {
        const executable = windows ? windowsGit(effective.PATH ?? '') : which('git', effective);
        if (!executable) return null;
        if (windows && (!local(process.cwd()) ||
            ['git.exe', 'git.com'].some(name => fileStamp(join(process.cwd(), name), 'file', true)))) return null;
        const programData = windows ? effective.PROGRAMDATA : undefined;
        if (windows && (!programData || !local(programData))) return null;
        const key = sha256(JSON.stringify([entries, executable, fileStamp(executable, 'file'), programData, effective.HOMEDRIVE, effective.HOMEPATH]));
        return { key, cwd, programData };
    } catch { return null; }
}
export type ConfigInputs = NonNullable<ReturnType<typeof configurationInputs>>;

export function gitConfigPaths({ cwd, programData }: ConfigInputs, env: NodeJS.ProcessEnv): string[] | null {
    try {
        // Ask Git where it reads config, including default files that do not
        // exist yet. Older Git falls back to ordinary checkout verification.
        const git = new GitInvocation(cwd, 500, undefined, undefined, env);
        const local = localPaths();
        const paths = new Set<string>();
        for (const name of ['GIT_CONFIG_SYSTEM', 'GIT_CONFIG_GLOBAL']) {
            const result = git.command(['var', name]);
            if (result.code === 1 && !result.stderr.length && !result.stdout.length) continue;
            if (result.code !== 0 || result.stderr.length || result.stdout.length > 32768) return null;
            for (const path of result.stdout.toString('utf8').replace(/\r?\n$/u, '').split(/\r?\n/u)) {
                if (/[\p{Cc}\p{Cs}]/u.test(path) || path.includes('\uFFFD') || !local(path)) return null;
                paths.add(resolve(path));
            }
        }
        if (programData) paths.add(join(programData, 'Git', 'config'));
        return paths.size > 0 && paths.size <= 8 ? [...paths] : null;
    } catch { return null; }
}

function textFile(path: string, max: number): string | undefined {
    return readBoundedRegularFile(path, max)?.toString('utf8');
}

export function projectUnchanged(evidence: ProjectEvidence): boolean {
    try {
        return evidence.watched.every(({ path, kind, optional, stamp }) => fileStamp(path, kind, optional) === stamp);
    } catch { return false; }
}

function ancestors(path: string): string[] {
    const result: string[] = [];
    for (let parent = dirname(path); parent !== dirname(parent); parent = dirname(parent))
        result.push(parent);
    return result.reverse();
}

export function projectEvidence(cwd: string, configPaths: string[]): ProjectEvidence | null {
    try {
        const git = join(cwd, '.git'), watched: WatchedPath[] = [];
        const watch = (path: string, kind: FileKind, optional = false) => {
            const stamp = fileStamp(path, kind, optional);
            watched.push({ path, kind, optional, stamp });
            return stamp;
        };
        watch(cwd, 'parent');
        watch(git, 'directory');
        watch(join(git, 'refs'), 'directory');
        watch(join(git, 'objects'), 'directory');
        watch(join(git, 'objects', 'info'), 'directory', true);
        // Linked worktrees, alternates, replacement objects and other ref
        // stores retain Git's normal verification path.
        for (const entry of ['commondir', 'gitdir', 'config.worktree', 'reftable', 'refs/replace', 'objects/info/alternates', 'objects/info/http-alternates'])
            if (watch(join(git, entry), 'file', true)) return null;
        const repoConfig = join(git, 'config');
        const visited = new Set<string>();
        for (const path of [...configPaths, repoConfig]) {
            if (path !== repoConfig && !ancestors(path).every(parent => {
                if (visited.has(parent)) return true;
                if (!watch(parent, 'parent', true)) return false;
                visited.add(parent);
                return true;
            })) continue;
            if (watch(path, 'file', path !== repoConfig)) {
                if (realpathSync.native(path) !== path) return null;
                const value = textFile(path, MAX_CONFIG_BYTES);
                if (value === undefined || /include|worktree|reftable|partialclone|promisor|\\\r?\n/iu.test(value)) return null;
            }
        }
        const packedRefs = join(git, 'packed-refs');
        const packed = watch(packedRefs, 'file', true) ? textFile(packedRefs, MAX_CONFIG_BYTES) : '';
        if (packed === undefined || / refs\/replace\//u.test(packed)) return null;
        const headPath = join(git, 'HEAD');
        watch(headPath, 'file');
        const head = textFile(headPath, 1024)?.trimEnd();
        if (!head) return null;
        const ref = SIMPLE_HEAD.exec(head)?.[1];
        if (ref) {
            const components = ref.split('/');
            if (components.length > 8) return null;
            for (let idx = 1; idx < components.length; idx++)
                watch(join(git, ...components.slice(0, idx)), 'directory');
            watch(join(git, ref), 'file');
        }
        const oid = ref ? textFile(join(git, ref), 128)?.trimEnd() : head;
        if (!oid || !OID.test(oid)) return null;
        const fanout = join(git, 'objects', oid.slice(0, 2));
        watch(fanout, 'directory');
        watch(join(fanout, oid.slice(2)), 'file');
        watch(join(git, 'objects', 'pack'), 'directory', true);
        return { oid, watched };
    } catch { return null; }
}
