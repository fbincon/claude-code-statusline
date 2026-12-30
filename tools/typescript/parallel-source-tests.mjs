import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  closeSync, constants, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { removeTree } from '../../packages/platform/dist/src/remove-tree.js';

const replayFile = 'dist/typescript/tools/migration/ts-03/test/replay.test.js';
const countFields = ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];
const summary = new RegExp(countFields.map(field => `^ℹ ${field} ([0-9]+)\\r?$`).join('\\n') +
  '\\n^ℹ duration_ms ([0-9]+(?:\\.[0-9]+)?)\\r?$', 'gmu');

// Long process and terminal fixtures from full-suite timings. These estimates
// affect launch order only. File size ranks unmeasured files.
const runFirst = new Map([
  [replayFile, 32],
  ['dist/typescript/tools/migration/ts-04/test/task-refresh-pty.test.js', 30],
  ['dist/typescript/tools/migration/ts-03/test/mod-backend.test.js', 23],
  ['dist/typescript/tools/migration/ts-04/test/install-review.test.js', 22],
  ['packages/cli/dist/test/migration-layout.test.js', 19],
  ['dist/typescript/tools/migration/ts-04/test/mod-install.test.js', 16],
  ['dist/typescript/tools/migration/ts-04/test/mod-transition.test.js', 13],
  ['dist/typescript/tools/migration/ts-04/test/editor-session.test.js', 10],
]);

function workerCount(value) {
  assert(/^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value)), 'Invalid product worker grant');
  return Number(value);
}

function readGrant(path, initial) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return { workers: initial, generation: 0 };
    throw error;
  }
  try {
    const info = fstatSync(fd);
    assert(info.isFile() && info.size <= 128 && (process.getuid === undefined || info.uid === process.getuid()),
      'Invalid product worker grant file');
    const { generation, workers } = JSON.parse(readFileSync(fd, 'utf8'));
    assert(Number.isSafeInteger(generation) && generation >= 0 && Number.isSafeInteger(workers) && workers > 0,
      'Invalid product worker grant');
    return { generation, workers };
  } finally {
    closeSync(fd);
  }
}

function progressWriter(path) {
  let last;
  return state => {
    const line = JSON.stringify(state) + '\n';
    if (line === last) return;
    const draft = path + '.' + process.pid + '.tmp';
    writeFileSync(draft, line, { flag: 'wx', mode: 0o600 });
    try {
      renameSync(draft, path);
      last = line;
    } finally {
      rmSync(draft, { force: true });
    }
  };
}

function fileEnvironment(base, workspace, workers) {
  const home = join(workspace, 'h'), temp = join(workspace, 't');
  mkdirSync(workspace, { mode: 0o700 });
  for (const path of [home, temp]) mkdirSync(path, { mode: 0o700 });
  const env = { ...base, HOME: home, USERPROFILE: home, TMPDIR: temp, TMP: temp, TEMP: temp,
    XDG_CONFIG_HOME: join(home, '.config'), XDG_CACHE_HOME: join(home, '.cache'), XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'), XDG_RUNTIME_DIR: temp, CLAUDE_CONFIG_DIR: join(home, '.claude'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: base.GIT_CONFIG_GLOBAL === '/dev/null' ? '/dev/null' : join(home, '.gitconfig'),
    npm_config_cache: join(home, '.npm'),
    STATUSLINE_TEST_WORKERS: String(workers), NODE_DISABLE_COLORS: '1',
  };
  delete env.CLAUDE_STATUSLINE_RUNTIME_DIR;
  delete env.CLAUDE_STATUSLINE_SESSIONS_DIR;
  delete env.NODE_TEST_CONTEXT;
  delete env.FORCE_COLOR;
  return env;
}

export function parseSourceFileSummary(text) {
  const match = Array.from(text.matchAll(summary)).at(-1);
  assert(match, 'Missing source file test summary');
  const counts = Object.fromEntries(countFields.map((field, index) => [field, Number(match[index + 1])]));
  assert(Object.values(counts).every(Number.isSafeInteger) && counts.tests > 0 &&
    counts.tests === counts.pass + counts.fail + counts.cancelled + counts.skipped + counts.todo,
  'Incomplete source file test counts');
  const duration = Number(match.at(-1));
  assert(Number.isFinite(duration) && duration >= 0, 'Invalid source file test duration');
  return { counts, duration, log: text.slice(0, match.index) + text.slice(match.index + match[0].length) };
}

async function testSourceFile(file, env) {
  // Each worker is its own process and runs exactly one file. Disabling Node's
  // additional child wrapper retains that isolation without a second process.
  const { error, stdout, stderr } = await new Promise(resolve => {
    const command = execFile(process.execPath, ['--test', '--test-isolation=none', '--test-reporter=spec', '--', file],
      { env, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    command.stdin?.end();
  });
  let parsed;
  try {
    if (!error) parsed = parseSourceFileSummary(stdout);
  } finally {
    const log = parsed?.log ?? stdout;
    if (log.trim()) process.stdout.write(log.endsWith('\n') ? log : log + '\n');
    if (stderr) process.stderr.write(stderr.endsWith('\n') ? stderr : stderr + '\n');
  }
  if (error) throw new Error(`Source test failed: ${file}`, { cause: error });
  const { counts } = parsed;
  assert(!(counts.fail || counts.cancelled || counts.todo), `Source test did not pass: ${file}`);
  return parsed;
}

function orderingHints(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 65_536) return new Map();
    const values = JSON.parse(readFileSync(fd, 'utf8'));
    return new Map(Object.entries(values).filter(([, duration]) => Number.isFinite(duration) && duration > 0));
  } catch {
    return new Map();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export async function runParallelSourceTests(files, env, grantPath) {
  const initial = workerCount(env.STATUSLINE_TEST_WORKERS ?? '1');
  const output = dirname(grantPath);
  const previous = orderingHints(join(output, 'product-order.json'));
  const jobs = files.map(file => ({ file, weight: previous.get(file) ?? 1000 * (runFirst.get(file) ?? statSync(file).size / 16_384) }))
    .sort((a, b) => b.weight - a.weight);
  const durations = new Map();
  const totals = Object.fromEntries(countFields.map(field => [field, 0]));
  const publish = progressWriter(join(output, 'workers-state.json'));
  const base = mkdtempSync(join(tmpdir(), 'p-'));
  const started = performance.now();
  const failed = [];
  let maximumGrant = initial, maxRunning = 0, running = 0, nextIndex = 0;
  try {
    console.log(JSON.stringify({ test_group: 'parallel', files: files.length, workers: initial }));
    await new Promise((resolve, reject) => {
      let fatal;
      function fill() {
        try {
          if (!fatal) {
            const grant = readGrant(grantPath, initial);
            maximumGrant = Math.max(maximumGrant, grant.workers);
            while (running < grant.workers && jobs.length) {
              const room = grant.workers - running;
              // Use an open slot for another file while replay awaits a second
              // slot. A one-worker grant can still finish the suite.
              const index = room === 1 && (running > 0 || jobs.length > 1)
                ? jobs.findIndex(job => job.file !== replayFile) : 0;
              if (index === -1) break;
              const [{ file }] = jobs.splice(index, 1);
              // The replay file runs 161 subprocesses. Allocate some of
              // the open slots to it and leave slots for the other ready files.
              const workers = file === replayFile
                ? Math.min(availableParallelism(), jobs.length ? Math.max(Math.min(2, room), Math.ceil(room / 2)) : room)
                : 1;
              const directory = join(base, (nextIndex++).toString(36));
              running += workers;
              maxRunning = Math.max(maxRunning, running);
              Promise.resolve().then(async () => {
                try {
                  return await testSourceFile(file, fileEnvironment(env, directory, workers));
                } finally {
                  removeTree(directory);
                  assert(!existsSync(directory), 'Source test workspace remained');
                }
              }).then(({ counts, duration }) => {
                for (const key of countFields) totals[key] += counts[key];
                durations.set(file, Math.round(duration));
              })
                .catch(error => { failed.push(new Error(`Source test process did not pass: ${file}`, { cause: error })); })
                .finally(() => { running -= workers; fill(); });
            }
            publish({ ...grant, running, remaining: jobs.length });
          }
        } catch (error) {
          fatal = error;
        }
        if (running || (!fatal && jobs.length)) return;
        clearInterval(timer);
        if (fatal) reject(fatal);
        else resolve();
      }
      const timer = setInterval(fill, 100);
      fill();
    });
    if (failed.length) throw new AggregateError(failed, 'Source test files failed');
    assert(totals.pass > 0, 'No source tests passed');
    for (const key of countFields) console.log(`ℹ ${key} ${totals[key]}`);
    console.log(`ℹ duration_ms ${(performance.now() - started).toFixed(6)}`);
    return { name: 'parallel', files: files.length, exit_code: 0, test_files: files,
      maximum_grant_seen: maximumGrant, max_running: maxRunning,
      file_durations_ms: Object.fromEntries(files.map(file => [file, durations.get(file)])) };
  } finally {
    removeTree(base);
    assert(!existsSync(base), 'Source test scratch directory remained');
  }
}
