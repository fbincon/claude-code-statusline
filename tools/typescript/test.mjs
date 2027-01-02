import { appendFileSync, closeSync, createReadStream, fsyncSync, openSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { readTestInventory, testGroups } from '../../dist/typescript/tools/checks/test-inventory.js';
import { resolveTestWorkers, testResponsibility } from '../../dist/typescript/tools/checks/test-responsibilities.js';
import { runParallelSourceTests } from './parallel-source-tests.mjs';
import { canonicalPath, sourceEventsEnv, syntheticFileTest } from './source-test-reporter.mjs';

const args = process.argv.slice(2).filter(arg => arg !== '--runtime');
const runtime = process.argv.includes('--runtime');
const scope = runtime ? 'runtime' : 'source';
const inventory = readTestInventory(process.cwd());
const unmapped = inventory.unmapped.filter(row => !runtime || testGroups(row.source, inventory.workspaces).includes(scope));
const orphans = runtime ? [] : inventory.orphan_outputs;
if (unmapped.length || orphans.length) {
  const sources = unmapped.map(row => `${row.source} (${row.reason})`);
  const outputs = orphans.map(file => `${file} (unowned compiled test)`);
  throw new Error(`Incomplete ${scope} test inventory:\n` + [...sources, ...outputs].join('\n'));
}
const entries = inventory.tests.filter(row => row.groups.includes(scope))
  .sort((left, right) => left.output < right.output ? -1 : Number(left.output > right.output));
if (!entries.length) throw new Error(`No compiled tests in the ${scope} inventory`);

const report = process.env.TS05_SOURCE_GROUP_REPORT;
const phaseReport = process.env.TS05_PHASE_EVENTS;
const grantPath = process.argv.length === 2 ? process.env.STATUSLINE_PRODUCT_GRANT : undefined;
const eventsPath = process.env[sourceEventsEnv];
if (eventsPath && args.length) throw new Error('Test case reports require an unfiltered invocation');
for (const key of ['STATUSLINE_PRODUCT_GRANT', 'TS05_SOURCE_GROUP_REPORT', 'TS05_PHASE_EVENTS', sourceEventsEnv]) {
  delete process.env[key];
}
const childEnv = { ...process.env };
const eventsFd = eventsPath ? openSync(eventsPath, 'wx', 0o600) : undefined;
const recordFile = eventsFd === undefined ? undefined : async path => {
  for await (const chunk of createReadStream(path)) writeFileSync(eventsFd, chunk);
};

function phase(name, event) {
  if (report && phaseReport) appendFileSync(phaseReport, JSON.stringify({ name, event }) + '\n');
}

async function runStaticGroup(files, concurrency) {
  if (args.length) {
    // Retain the existing literal Node CLI options for interactive diagnostics.
    const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...args, ...files],
      { stdio: 'inherit', env: childEnv });
    if (result.error) throw result.error;
    return result.status ?? 1;
  }
  // The ordinary npm path sends the selected files to the Test Runner API.
  // Node still uses isolated per-file subprocesses, without a giant argv.
  const tests = run({ files, concurrency });
  let exitCode = 0;
  const observed = new Set();
  tests.on('test:fail', result => { if (!result.todo && !result.skip) exitCode = 1; });
  tests.on('test:summary', result => { if (!result.success) exitCode = 1; });
  tests.on('test:pass', result => {
    if (!runtime && result.entryFile && (result.details.type !== 'suite' || result.skip)) {
      const file = canonicalPath(result.entryFile);
      if (!syntheticFileTest(result, file)) observed.add(file);
    }
  });
  await pipeline(tests, new spec(), process.stdout, { end: false });
  // The complete source suite uses the pinned development Node. The
  // compatibility runtime suite also runs on earlier supported Node versions,
  // whose programmatic events do not all provide entryFile.
  const missing = !runtime && !exitCode ? files.filter(file => !observed.has(canonicalPath(file))) : [];
  if (missing.length) throw new Error('No test cases registered for: ' + missing.join(', '));
  return exitCode;
}

try {
  if (grantPath) {
    phase('parallel', 'start');
    let result;
    try {
      const { group, counts } = await runParallelSourceTests(entries, childEnv, { grantPath, recordFile });
      if (!counts.pass) throw new Error('No source tests passed');
      result = group;
    } catch (error) {
      phase('parallel', 'fail');
      throw error;
    }
    phase('parallel', 'end');
    if (report) writeFileSync(report, JSON.stringify([result]) + '\n', { flag: 'wx' });
  } else {
    const groups = new Map([['isolated', []], ['serial', []]]);
    for (const row of entries) {
      const name = testResponsibility(row.output).serial ? 'serial' : 'isolated';
      groups.get(name).push(row);
    }
    const concurrency = resolveTestWorkers(process.env.STATUSLINE_TEST_WORKERS);
    const completed = [];
    const selectedGroupCount = [...groups.values()].filter(group => group.length).length;
    let passed = 0;
    for (const [name, selected] of groups) {
      if (!selected.length) continue;
      const workers = name === 'isolated' ? concurrency : 1;
      phase(name, 'start');
      try {
        if (recordFile) {
          const { counts } = await runParallelSourceTests(selected, childEnv, { recordFile, name, workers });
          passed += counts.pass;
        } else {
          console.log(JSON.stringify({ test_group: name, files: selected.length, workers }));
          process.exitCode = await runStaticGroup(selected.map(row => row.output), workers);
        }
      } catch (error) {
        phase(name, 'fail');
        throw error;
      }
      if (process.exitCode) {
        phase(name, 'fail');
        break;
      }
      phase(name, 'end');
      completed.push({ name, files: selected.length, exit_code: 0 });
    }
    if (recordFile && !passed) throw new Error('No source tests passed');
    if (report && !process.exitCode) {
      if (args.length || completed.length !== selectedGroupCount) throw new Error('Incomplete source test groups');
      writeFileSync(report, JSON.stringify(completed) + '\n', { flag: 'wx' });
    }
  }
} finally {
  if (eventsFd !== undefined) {
    try { fsyncSync(eventsFd); }
    finally { closeSync(eventsFd); }
  }
}
