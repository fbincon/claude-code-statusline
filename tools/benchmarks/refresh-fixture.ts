import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { defaultDisplay, defaultItem, validateDisplay } from '@fbincon/statusline-core/config/display';
import { strip } from '@fbincon/statusline-core/rendering/layout';
import { record } from '../migration/ts-03/performance/fixtures.js';
import { sha256 } from '../build/files.js';

export const MODEL = 'statusline-fixture-model';
export const FIXTURE = { rows: 6000, tracked_files: 512, columns: 160, host_payload_version: '2.1.358' };
export type Period = 1 | 2 | 3 | 5 | null;
export type Phase = 'initial' | 'updated';

/** Build the runner environment from scratch. Only OS process launch and Git discovery inherit values. */
export function fixtureEnvironment(root: string): NodeJS.ProcessEnv {
    const names = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC']);
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => names.has(key.toUpperCase()))
        .map(([key, value]) => [key.toUpperCase(), value]));
    const home = join(root, 'home'), temp = join(root, 'temp'), config = join(root, 'claude');
    for (const directory of [home, temp, config]) fs.mkdirSync(directory);
    const gitConfig = join(home, '.gitconfig');
    fs.writeFileSync(gitConfig, '');
    return {
        ...inherited, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
        TEMP: temp, TMP: temp, TMPDIR: temp, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1',
        GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', TZ: 'UTC',
        CLAUDE_CONFIG_DIR: config, CLAUDECODE: '1', COLUMNS: String(FIXTURE.columns), LINES: '40',
        NODE_DISABLE_COMPILE_CACHE: '1',
    };
}

function git(directory: string, env: NodeJS.ProcessEnv, ...args: string[]): string {
    return execFileSync('git', ['-C', directory, ...args], {
        env, encoding: 'utf8', timeout: 20_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
}

export function prepareRepository(root: string): { root: string; git: string; initial_head: string; updated_head: string } {
    const env = fixtureEnvironment(root), worktree = join(root, 'worktree');
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = '2026-10-14T00:00:00Z';
    fs.mkdirSync(worktree);
    const run = (...args: string[]) => git(worktree, env, ...args);
    const commit = (message: string) => run('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
    run('init', '-q', '-b', 'main', '--template=');
    run('config', 'core.autocrlf', 'false');
    for (let index = 0; index < FIXTURE.tracked_files; index++)
        fs.writeFileSync(join(worktree, 'tracked-' + index + '.txt'), 'benchmark fixture\n');
    run('add', '.');
    commit('Base');
    function feature(branch: string, lines: number) {
        run('switch', '--quiet', '-c', branch, 'main');
        fs.writeFileSync(join(worktree, 'difference.txt'), 'added line\n'.repeat(lines));
        run('add', 'difference.txt');
        commit(branch);
        return run('rev-parse', 'HEAD');
    }
    const initial = feature('perf-initial', 2), updated = feature('perf-updated', 5);
    run('switch', '--quiet', 'perf-initial');
    return { root: worktree, git: run('--version'), initial_head: initial, updated_head: updated };
}

export function prepareRefresh(root: string, seed: string, period: Period) {
    const env = fixtureEnvironment(root), cwd = join(root, 'worktree');
    fs.cpSync(seed, cwd, { recursive: true });
    fs.writeFileSync(join(cwd, 'tracked-0.txt'), 'modified benchmark fixture\n');
    fs.writeFileSync(join(cwd, 'untracked-a.txt'), 'untracked benchmark fixture\n');
    const history = join(root, 'session.jsonl');
    fs.writeFileSync(history, Array.from({ length: FIXTURE.rows }, (_, index) => record(index)).join(''));
    const defaults = defaultDisplay();
    const rows = [['model'], ['git'], ['branch-diff'], ['input-tokens', 'output-tokens']];
    const display = validateDisplay({
        ...defaults, groups: [], use_colors: false, separator_style: 'classic', scope_labels: 'off', statusline_language: 'en',
        subagents: { ...defaults.subagents, enabled: false },
        layout: { mode: 'explicit', rows }, formatting: { ...defaults.formatting, icons: 'legacy', labels: 'legacy', number_format: 'full' },
        metrics: { branch_diff_base_ref: 'main' },
        instances: rows.flat().map(type_id => ({ id: type_id, type_id, enabled: true, text: null, options: defaultItem() })),
    });
    fs.writeFileSync(join(env.CLAUDE_CONFIG_DIR!, 'claude-statusline.json'), JSON.stringify(display));
    const statusLine = { type: 'command', padding: 0, command: 'fixture-render', ...(period === null ? {} : { refreshInterval: period }) };
    fs.writeFileSync(join(env.CLAUDE_CONFIG_DIR!, 'settings.json'), JSON.stringify({ statusLine }));
    const input = JSON.stringify({
        version: FIXTURE.host_payload_version, cwd, workspace: { current_dir: cwd, project_dir: cwd },
        session_id: 'render-benchmark', transcript_path: history, model: { id: MODEL },
    });
    return {
        cwd, env, input, transcript_bytes: fs.statSync(history).size,
        update() {
            git(cwd, env, 'switch', '--quiet', 'perf-updated');
            fs.writeFileSync(join(cwd, 'untracked-b.txt'), 'new untracked benchmark fixture\n');
            fs.appendFileSync(history, record(FIXTURE.rows));
        },
    };
}

const expected = {
    initial: { git: 'Git perf-initial ~1?1', diff: 'Diff 1 files +2/-0', tokens: FIXTURE.rows },
    updated: { git: 'Git perf-updated ~1?2', diff: 'Diff 1 files +5/-0', tokens: FIXTURE.rows + 1 },
} as const;

type Value = 'current' | 'previous' | 'transitional' | 'unavailable';
export interface RenderOutput {
    git: Value;
    diff: Value;
    usage: Value;
    complete: boolean;
    output_sha256: string | null;
}

export function observeOutput(stdout: string, phase: Phase): RenderOutput {
    const rows = strip(stdout).split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
    assert.equal(rows[0], MODEL, 'Missing fixture model');
    // Allow known placeholders and prior samples while an asynchronous refresh is still in flight.
    const inspect = (row: string | undefined, next: string, prior: string, missing: string[]): Value => {
        if (row === next) return 'current';
        if (phase === 'updated' && row === prior) return 'previous';
        assert(row === undefined || missing.includes(row), 'Unexpected fixture observation');
        return 'unavailable';
    };
    const target = expected[phase], old = expected.initial;
    const gitRow = rows.find(row => row.startsWith('Git'));
    // Background Git can observe the HEAD change and the untracked file in separate samples.
    const mixed = phase === 'updated' && (gitRow === 'Git perf-updated ~1?1' || gitRow === 'Git perf-initial ~1?2');
    const gitValue = mixed ? 'transitional' : inspect(gitRow, target.git, old.git, ['Git …', 'Git!']);
    const diff = inspect(rows.find(row => row.startsWith('Diff')), target.diff, old.diff, ['Diff —']);
    const tokens = (n: number) => 'in ' + n * 22 + ' out ' + n * 5;
    const usage = inspect(rows.find(row => row.startsWith('in '))?.replace(/[^\d]+out\s*/u, ' out '),
        tokens(target.tokens), tokens(old.tokens), []);
    const complete = gitValue === 'current' && diff === 'current' && usage === 'current';
    if (complete) assert.equal(rows.length, 4, 'Unexpected row count');
    return { git: gitValue, diff, usage, complete, output_sha256: complete ? sha256(stdout) : null };
}
