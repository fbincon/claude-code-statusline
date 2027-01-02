import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  closeSync, constants, createReadStream, existsSync, fstatSync,
  mkdtempSync, openSync, readFileSync, statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setImmediate as yieldToWorkers, setTimeout as delay } from 'node:timers/promises';
import { FIXTURE_CLEANUP_MS } from '../../dist/typescript/tools/acceptance/budgets.js';
import { fileEnvironment, progressWriter, readGrant, testFileQueue } from '../../dist/typescript/tools/checks/test-workers.js';
import { removeTree } from '../../packages/platform/dist/src/remove-tree.js';
import { sourceCountFields, sourceFileEnv, sourceFileEventsEnv } from './source-test-reporter.mjs';

const reporter = new URL('./source-test-reporter.mjs', import.meta.url).href;

// Long process and terminal fixtures from full-suite timings. These estimates
// affect launch order only. File size ranks unmeasured files.
const runFirst = new Map([
  ['tools/migration/ts-04/test/task-refresh-pty.test.ts', 30],
  ['tools/migration/ts-03/test/mod-backend.test.ts', 23],
  ['tools/migration/ts-04/test/install-review.test.ts', 22],
  ['packages/cli/test/migration-layout.test.ts', 19],
  ['tools/migration/ts-04/test/mod-install.test.ts', 16],
  ['tools/migration/ts-04/test/mod-transition.test.ts', 13],
  ['tools/migration/ts-04/test/editor-session.test.ts', 10],
]);

function workerCount(value) {
  assert(/^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value)), 'Invalid product worker grant');
  return Number(value);
}

async function testSourceFile(file, directory, env, elastic) {
  const stdout = openSync(join(directory, 'stdout.log'), 'wx', 0o600);
  let stderr;
  try {
    stderr = openSync(join(directory, 'stderr.log'), 'wx', 0o600);
    // The elastic runner already creates one private process per test file.
    // The ordinary static mode retains Node's own process isolation.
    const isolation = elastic ? ['--test-isolation=none'] : [];
    const args = ['--test', ...isolation, '--test-reporter=' + reporter, '--', file];
    const child = spawn(process.execPath, args, {
      env: {
        ...env, [sourceFileEnv]: file, [sourceFileEventsEnv]: join(directory, 'events.ndjson'),
      },
      stdio: ['ignore', stdout, stderr],
    });
    const [exit, signal] = await once(child, 'close');
    if (exit !== 0) throw new Error(`Node test failed for ${file} (${signal ?? exit})`);
    const summaryPath = join(directory, 'events.ndjson.summary');
    assert(existsSync(summaryPath), `Node did not report completed test cases for ${file}`);
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    const counts = summary.counts;
    assert(!(counts.fail || counts.cancelled || counts.todo), `Source test did not pass: ${file}`);
    return summary;
  } finally {
    closeSync(stdout);
    if (stderr !== undefined) closeSync(stderr);
  }
}

async function relayLog(path, output) {
  if (!existsSync(path)) return;
  let lastByte;
  for await (const chunk of createReadStream(path)) {
    if (!output.write(chunk)) await once(output, 'drain');
    lastByte = chunk.at(-1);
  }
  if (lastByte !== undefined && lastByte !== 10 && !output.write('\n')) await once(output, 'drain');
}

function orderingHints(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = fstatSync(fd);
    if (!info.isFile()) return new Map();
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

export async function runParallelSourceTests(entries, env, { grantPath, recordFile, name = 'parallel', workers }) {
  const initial = workers ?? workerCount(env.STATUSLINE_TEST_WORKERS ?? '1');
  const previous = grantPath ? orderingHints(join(dirname(grantPath), 'product-order.json')) : new Map();
  const candidates = entries.map(({ output: file, source }) => ({ file, source }));
  if (grantPath) {
    for (const row of candidates) {
      row.weight = previous.get(row.file) ?? 1000 * (runFirst.get(row.source) ?? statSync(row.file).size / 16_384);
    }
    candidates.sort((a, b) => b.weight - a.weight);
  }
  const jobs = testFileQueue(candidates);
  const durations = new Map();
  const totals = Object.fromEntries(sourceCountFields.map(field => [field, 0]));
  const fixedGrant = { generation: 0, workers: initial };
  const publish = grantPath ? progressWriter(join(dirname(grantPath), 'workers-state.json')) : () => true;
  const base = mkdtempSync(join(tmpdir(), 'p-'));
  const started = performance.now();
  const failed = [];
  const cleanups = new Set();
  let logRelay = Promise.resolve();
  let maximumGrant = initial, maxRunning = 0, running = 0, nextIndex = 0, active = 0, completed = 0;

  function finishFile(file, directory) {
    // Forward a whole file's output and its report without interleaving output
    // fragments from other files. Each stream applies backpressure.
    logRelay = logRelay.then(async () => {
      await relayLog(join(directory, 'stdout.log'), process.stdout);
      await relayLog(join(directory, 'stderr.log'), process.stderr);
      const events = join(directory, 'events.ndjson');
      if (existsSync(events)) await recordFile?.(events);
    }).catch(error => { failed.push(new Error(`Cannot publish source test evidence: ${file}`, { cause: error })); });
    const cleanup = logRelay.then(() => removeTestHome(directory))
      .catch(error => { failed.push(new Error(`Source test workspace cleanup failed: ${file}`, { cause: error })); })
      .finally(() => { cleanups.delete(cleanup); });
    cleanups.add(cleanup);
  }

  try {
    console.log(JSON.stringify({ test_group: name, files: entries.length, workers: initial }));
    await new Promise((resolve, reject) => {
      let fatal;
      function fill() {
        try {
          if (!fatal) {
            const grant = grantPath ? readGrant(grantPath, fixedGrant) : fixedGrant;
            maximumGrant = Math.max(maximumGrant, grant.workers);
            while (running < grant.workers && jobs.length) {
              const allocation = jobs.take(grant.workers - running, running);
              if (!allocation) break;
              const { job: { file }, workers: allocated } = allocation;
              const directory = join(base, (nextIndex++).toString(36));
              running += allocated;
              active++;
              maxRunning = Math.max(maxRunning, running);
              Promise.resolve().then(() => testSourceFile(file, directory, fileEnvironment(env, directory, allocated), Boolean(grantPath)))
                .then(({ counts, duration_ms: durationMs }) => {
                  for (const key of sourceCountFields) totals[key] += counts[key];
                  durations.set(file, Math.round(durationMs));
                })
                .catch(error => { failed.push(new Error(`Source test process did not pass: ${file}`, { cause: error })); })
                .finally(() => {
                  finishFile(file, directory);
                  running -= allocated;
                  active--;
                  completed++;
                  fill();
                });
            }
            const work = recordFile ? { phase: 'source', active, completed } : undefined;
            if (!publish(grant, running, jobs.length, work)) return;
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
  for (const key of sourceCountFields) console.log(`ℹ ${key} ${totals[key]}`);
  console.log(`ℹ duration_ms ${(performance.now() - started).toFixed(6)}`);
  const group = { name, files: entries.length, exit_code: 0, test_files: entries.map(row => row.output),
    maximum_grant_seen: maximumGrant, max_running: maxRunning,
    file_durations_ms: Object.fromEntries(entries.map(({ output }) => [output, durations.get(output)])) };
  return { group, counts: totals };
}
