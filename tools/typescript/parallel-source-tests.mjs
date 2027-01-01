import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  closeSync, constants, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate as yieldToWorkers, setTimeout as delay } from 'node:timers/promises';
import { FIXTURE_CLEANUP_MS } from '../../dist/typescript/tools/acceptance/budgets.js';
import { fileEnvironment, progressWriter, readGrant, takeTestFile } from '../../dist/typescript/tools/checks/test-workers.js';
import { removeTree } from '../../packages/platform/dist/src/remove-tree.js';

const countFields = ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];
const summary = new RegExp(countFields.map(field => `^ℹ ${field} ([0-9]+)\\r?$`).join('\\n') +
  '\\n^ℹ duration_ms ([0-9]+(?:\\.[0-9]+)?)\\r?$', 'gmu');

// Long process and terminal fixtures from full-suite timings. These estimates
// affect launch order only. File size ranks unmeasured files.
const runFirst = new Map([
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

// A console helper can keep a private home open after its test process exits.
// Keep the directory unique and retry independently of worker admission.
async function removeTestHome(directory) {
  const deadline = performance.now() + FIXTURE_CLEANUP_MS;
  await yieldToWorkers();
  for (let pause = 100; ; pause = Math.min(2000, pause * 2)) {
    try {
      removeTree(directory);
      assert(!existsSync(directory), 'Source test workspace remained');
      return;
    } catch (error) {
      const remaining = deadline - performance.now();
      if (process.platform !== 'win32' || error.code !== 'EBUSY' || remaining <= 0) throw error;
      await delay(Math.min(remaining, pause));
    }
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
  const cleanups = [];
  let maximumGrant = initial, maxRunning = 0, running = 0, nextIndex = 0;
  try {
    console.log(JSON.stringify({ test_group: 'parallel', files: files.length, workers: initial }));
    await new Promise((resolve, reject) => {
      let fatal;
      function fill() {
        try {
          if (!fatal) {
            const grant = readGrant(grantPath, { generation: 0, workers: initial });
            maximumGrant = Math.max(maximumGrant, grant.workers);
            while (running < grant.workers && jobs.length) {
              const allocation = takeTestFile(jobs, grant.workers - running, running);
              if (!allocation) break;
              const { job: { file }, workers } = allocation;
              const directory = join(base, (nextIndex++).toString(36));
              running += workers;
              maxRunning = Math.max(maxRunning, running);
              Promise.resolve().then(() => testSourceFile(file, fileEnvironment(env, directory, workers)))
                .then(({ counts, duration }) => {
                  for (const key of countFields) totals[key] += counts[key];
                  durations.set(file, Math.round(duration));
                })
                .catch(error => { failed.push(new Error(`Source test process did not pass: ${file}`, { cause: error })); })
                .finally(() => {
                  running -= workers;
                  cleanups.push(removeTestHome(directory).catch(error => {
                    failed.push(new Error(`Source test workspace cleanup failed: ${file}`, { cause: error }));
                  }));
                  fill();
                });
            }
            if (!publish(grant, running, jobs.length)) return;
          }
        } catch (error) {
          console.error('Cannot update product test workers', error);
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
  } catch (error) {
    failed.push(error);
  }
  await Promise.all(cleanups);
  try {
    removeTree(base);
    assert(!existsSync(base), 'Source test scratch directory remained');
  } catch (error) {
    failed.push(error);
  }
  if (failed.length) throw new AggregateError(failed, 'Source test files failed');
  assert(totals.pass > 0, 'No source tests passed');
  for (const key of countFields) console.log(`ℹ ${key} ${totals[key]}`);
  console.log(`ℹ duration_ms ${(performance.now() - started).toFixed(6)}`);
  return { name: 'parallel', files: files.length, exit_code: 0, test_files: files,
    maximum_grant_seen: maximumGrant, max_running: maxRunning,
    file_durations_ms: Object.fromEntries(files.map(file => [file, durations.get(file)])) };
}
