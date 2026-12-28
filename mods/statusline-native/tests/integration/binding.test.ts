import { test, expect } from 'claude-code/testing';
import { START, RUN, setup } from '../fixtures.ts';

test('blank host configuration selects the bound Native directory', {
  options: { backendExecutable: '/node', backendArgs: ['/entry.js'], configDir: '/bound config 中文' },
}, async ($, on) => {
  const f = setup(on, '', { configuredDirectory: ' \t\u3000' });
  await $.session.start(START);
  await $.command.run(RUN);
  expect(f.calls[0]!.argv).toEqual(['/node', '/entry.js', 'ui', '--config-dir', '/bound config 中文']);
});

test('native hook passes the installed Node entry and literal arguments', {
  options: { backendExecutable: '/node with spaces/node', backendArgs: ['/installed 中文 & $`/entry.js'] },
}, async ($, on) => {
  const f = setup(on, '');
  await $.session.start(START);
  await $.command.run(RUN);
  expect(f.calls.length > 0).toBe(true);
  expect(f.calls[0]!.argv).toEqual(['/node with spaces/node', '/installed 中文 & $`/entry.js', 'ui', '--config-dir', '/tmp/config 中文 $`']);
});

test('native executable override discards the installed argument prefix', {
  options: { backendExecutable: '/node', backendArgs: ['/installed/entry.js'] },
}, async ($, on) => {
  const f = setup(on);
  await $.session.start(START);
  await $.command.run(RUN);
  expect(f.calls[0]!.argv).toEqual(['/tmp/bin with spaces/claude-statusline', 'ui', '--config-dir', '/tmp/config 中文 $`']);
});

test('native hook decodes the official CLI serialized multiple input', {
  options: { backendExecutable: '/node with spaces/node', backendArgs: JSON.stringify(['/installed 中文 & $`/entry.js']) },
}, async ($, on) => {
  const f = setup(on, '');
  await $.session.start(START);
  await $.command.run(RUN);
  expect(f.calls[0]!.argv).toEqual(['/node with spaces/node', '/installed 中文 & $`/entry.js', 'ui', '--config-dir', '/tmp/config 中文 $`']);
});
