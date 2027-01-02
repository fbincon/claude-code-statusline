/** Live worker grants and per-file isolation shared by local test runners. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, parse } from 'node:path';

interface Grant { generation: number; workers: number }

export function readGrant(path: string, initial: Grant): Grant {
    let fd: number;
    try {
        fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return initial;
        throw error;
    }
    try {
        const info = fs.fstatSync(fd);
        assert(info.isFile() && info.size <= 128 && (process.getuid === undefined || info.uid === process.getuid()),
            'Invalid worker grant file');
        const grant: Grant = JSON.parse(fs.readFileSync(fd, 'utf8'));
        assert(Number.isSafeInteger(grant.generation) && grant.generation >= 0 &&
            Number.isSafeInteger(grant.workers) && grant.workers > 0, 'Invalid worker grant');
        return { generation: grant.generation, workers: grant.workers };
    } finally {
        fs.closeSync(fd);
    }
}

interface WorkProgress {
    phase: string;
    active: number;
    completed: number;
}

export function progressWriter(path: string) {
    let last = '';
    let staged: string | undefined;
    let sharingFailure: { since: number; error: unknown } | undefined;
    const draft = path + '.' + process.pid + '.tmp';
    return (grant: Grant, running: number, remaining: number, work?: WorkProgress) => {
        const record = JSON.stringify({ ...grant, running, remaining, ...(work && { work }) }) + '\n';
        if (record === last && staged === undefined) return true;
        if (staged !== record) {
            if (staged !== undefined) fs.rmSync(draft, { force: true });
            staged = undefined;
            fs.writeFileSync(draft, record, { flag: 'wx', mode: 0o600 });
            staged = record;
        }
        try {
            fs.renameSync(draft, path);
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code ?? '';
            if (process.platform === 'win32' && ['EACCES', 'EBUSY', 'EPERM'].includes(code)) {
                // Retry replacement on the normal worker poll while the old
                // snapshot is open. Use the scheduler's per-file I/O budget.
                const now = performance.now();
                sharingFailure ??= { since: now, error };
                if (now - sharingFailure.since < 2000) return false;
                error = sharingFailure.error;
            }
            try { fs.rmSync(draft, { force: true }); }
            catch (cleanup) { throw new AggregateError([error, cleanup], 'Worker progress publication and cleanup failed'); }
            throw error;
        }
        sharingFailure = undefined;
        staged = undefined;
        last = record;
        return true;
    };
}

export function fileEnvironment(base: NodeJS.ProcessEnv, workspace: string, workers = 1): NodeJS.ProcessEnv {
    const home = join(workspace, 'h'), scratch = join(workspace, 't');
    fs.mkdirSync(workspace, { mode: 0o700 });
    fs.mkdirSync(home, { mode: 0o700 });
    fs.mkdirSync(scratch, { mode: 0o700 });
    const isolated: NodeJS.ProcessEnv = {
        HOME: home, USERPROFILE: home, TMPDIR: scratch, TMP: scratch, TEMP: scratch,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'),
        XDG_DATA_HOME: join(home, '.local', 'share'), XDG_STATE_HOME: join(home, '.local', 'state'),
        XDG_RUNTIME_DIR: scratch, CLAUDE_CONFIG_DIR: join(home, '.claude'),
        GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: base.GIT_CONFIG_GLOBAL === '/dev/null' ? '/dev/null' : join(home, '.gitconfig'), npm_config_cache: join(home, '.npm'),
        STATUSLINE_TEST_WORKERS: String(workers), NODE_DISABLE_COLORS: '1',
    };
    const discarded = new Set(['STATUSLINE_CI_GRANT', 'STATUSLINE_PRODUCT_GRANT', 'NODE_TEST_CONTEXT', 'FORCE_COLOR',
        'STATUSLINE_TEST_EVENTS', 'STATUSLINE_SOURCE_FILE', 'STATUSLINE_SOURCE_FILE_EVENTS', 'STATUSLINE_SOURCE_REPORTER_QUIET',
        'TS05_SOURCE_GROUP_REPORT', 'TS05_PHASE_EVENTS',
        'CLAUDE_STATUSLINE_RUNTIME_DIR', 'CLAUDE_STATUSLINE_SESSIONS_DIR']);
    const windows = process.platform === 'win32';
    if (windows) {
        const appData = join(home, 'AppData', 'Roaming'), localAppData = join(home, 'AppData', 'Local');
        const homeDrive = parse(home).root.slice(0, -1), prefix = join(home, 'npm-prefix');
        for (const path of [appData, localAppData]) fs.mkdirSync(path, { recursive: true });
        Object.assign(isolated, {
            APPDATA: appData, LOCALAPPDATA: localAppData, HOMEDRIVE: homeDrive, HOMEPATH: home.slice(homeDrive.length),
            npm_config_prefix: prefix, npm_config_userconfig: join(home, '.npmrc'),
            npm_config_globalconfig: join(prefix, 'etc', 'npmrc'),
        });
        // Node passes only one spelling of each Windows environment name.
        for (const key of Object.keys(isolated)) discarded.add(key.toUpperCase());
    }
    const env = Object.fromEntries(Object.entries(base).filter(([key]) => !discarded.has(windows ? key.toUpperCase() : key)));
    return { ...env, ...isolated };
}

export const frozenReplayFile = 'dist/typescript/tools/migration/ts-03/test/replay.test.js';
const FROZEN_REPLAY_SOURCE = 'tools/migration/ts-03/test/replay.test.ts';

/** Match the slash-separated keys in Git and compiled test inventories. */
export function repositoryTestPath(path: string): string {
    return path.replaceAll('\\', '/');
}

/** Charge the nested replay pool to the same grant used for sibling files. */
export function takeTestFile<T extends { file: string, source?: string }>(pending: T[], room: number, running: number) {
    if (room <= 0 || !pending.length) return;
    const replay = pending.findIndex(isFrozenReplay);
    let index = 0;
    if (replay >= 0) {
        if (canStartReplay(room, running, pending.length > 1)) index = replay;
        else if (replay === 0) {
            if (pending.length === 1) return;
            index = 1;
        }
    }
    const job = pending.splice(index, 1)[0]!;
    const workers = index === replay ? replayWorkers(room, pending.length > 0) : 1;
    return { job, workers };
}

function isFrozenReplay(job: { file: string, source?: string }): boolean {
    return job.source === undefined
        ? repositoryTestPath(job.file) === frozenReplayFile : job.source === FROZEN_REPLAY_SOURCE;
}

function canStartReplay(room: number, running: number, hasRegular: boolean): boolean {
    return room > 1 || (!running && !hasRegular);
}

function replayWorkers(room: number, hasRegular: boolean): number {
    return Math.min(availableParallelism(), hasRegular ? Math.max(2, Math.ceil(room / 2)) : room);
}

/** Preserve launch order without scanning and moving every pending file after each launch. */
export function testFileQueue<T extends { file: string, source?: string }>(ordered: T[]) {
    const replayIndex = ordered.findIndex(isFrozenReplay);
    let replay = replayIndex < 0 ? undefined : ordered[replayIndex];
    const regular = ordered.filter((_, index) => index !== replayIndex);
    let next = 0;
    return {
        get length() { return regular.length - next + Number(replay !== undefined); },
        take(room: number, running: number) {
            if (room <= 0) return;
            const hasRegular = next < regular.length;
            if (replay !== undefined && canStartReplay(room, running, hasRegular)) {
                const job = replay;
                replay = undefined;
                return { job, workers: replayWorkers(room, hasRegular) };
            }
            if (hasRegular) return { job: regular[next++]!, workers: 1 };
        },
    };
}
