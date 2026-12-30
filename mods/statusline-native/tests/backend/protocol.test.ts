import { component } from '../fixtures.ts';
import { expect, test } from 'claude-code/testing';
import {
  BackendError,
  parseResponse,
  processFailure,
  requestText,
  isDraft,
} from '../../lib/backend.ts';
import { description, output, readResult, reply, sample } from '../fixtures.ts';
import { PROTOCOL_VERSION, UNAVAILABLE_REASON_VALUES } from '../../lib/generated-contracts.ts';

test('all generated unavailable reasons are accepted and future unknown reasons refused', () => {
  const value = description();
  value.catalog[0]!.unavailable_reasons = [...UNAVAILABLE_REASON_VALUES];
  expect(parseResponse('describe', reply(value)).catalog.length).toBe(value.catalog.length);
  (value.catalog[0]!.unavailable_reasons as string[]).push('unknown-future-reason');
  expect(() => parseResponse('describe', reply(value))).toThrow();
});

test('scoped text validation matches Python Unicode limits and rejects unsafe characters', () => {
  const draft = readResult().draft;
  draft.display.instances.find(i=>i.id==='model-with-effort')!.options = { label: '😀'.repeat(256), icon: null, priority: 50, max_width: null, formatting: {}, foreground: null, background: null, visibility: "always", visibility_threshold: 70 };
  expect(isDraft(draft)).toBe(true);
  for (const value of ['😀'.repeat(257), 'bad\u0085text', 'bad\ud800text']) {
    draft.display.instances.find(i=>i.id==='model-with-effort')!.options.label = value;
    expect(isDraft(draft)).toBe(false);
  }
});

test('backend errors and protocol mismatches are explicit', () => {
  for (const stdout of [
    '',
    'partial {',
    JSON.stringify({ protocol_version: 6, result: sample('old protocol') }),
    JSON.stringify({ protocol_version: PROTOCOL_VERSION, result: {} }),
    JSON.stringify({
      protocol_version: PROTOCOL_VERSION,
      result: {},
      error: { code: 'bad', message: 'ambiguous' },
    }),
    JSON.stringify({
      protocol_version: PROTOCOL_VERSION,
      result: { sample: false, main: [], subagents: [] },
    }),
  ]) {
    expect(() =>
      parseResponse('preview', { exitCode: 0, stdout, stderr: '' }),
    ).toThrow();
  }
  expect(() =>
    parseResponse('read', {
      exitCode: 2,
      stdout: JSON.stringify({
        protocol_version: PROTOCOL_VERSION,
        error: { code: 'configuration_conflict', message: 'Reopen the editor' },
      }),
      stderr: '',
    }),
  ).toThrow('Reopen the editor');
});

test('Native reads supported icon modes and session label styling in the current editor draft', () => {
  const advertised = description();
  expect(parseResponse('describe', reply(advertised)).formatting_options.icons)
    .toEqual(['legacy', 'unicode', 'ascii', 'off', 'featured', 'rich', 'compact']);

  const current = readResult();
  current.draft.display.formatting.icons = 'featured';
  current.draft.display.instances[0]!.options.formatting.icons = 'compact';
  current.draft.display.subagents.instances[1]!.options.formatting.icons = 'rich';
  current.draft.display.subagents.instances[1]!.options.icon = '🤖';
  current.draft.display.scope_label_style = { text: '主会话 👩🏽‍💻', foreground: 'ansi:12', background: '#123456' };
  expect(parseResponse('read', reply(current))).toEqual(current);

  for (const protocol_version of [33, 35]) {
    const oldWire = output(JSON.stringify({ protocol_version, result: current }));
    expect(() => parseResponse('read', oldWire)).toThrow();
  }
  const { scope_label_style: _scopeLabelStyle, ...oldDisplay } = current.draft.display;
  for (const schema_version of [17, 18, 19]) {
    const incomplete = { ...current, draft: { ...current.draft, display: { ...oldDisplay, schema_version } } };
    expect(() => parseResponse('read', reply(incomplete))).toThrow();
  }
});

test('apply validates the saved draft, new revision and transaction outcome', () => {
  const saved = {
    ...readResult(),
    changed: true,
    backup_dir: '/tmp/backup 中文 spaces',
  };
  expect(parseResponse('apply', reply(saved))).toEqual(saved);
  const noop = { ...saved, changed: false, backup_dir: null };
  expect(parseResponse('apply', reply(noop))).toEqual(noop);
  for (const result of [
    { ...saved, changed: 'yes' },
    { ...saved, backup_dir: 1 },
    { ...saved, revision: 'stale' },
    { ...saved, draft: {} },
    readResult(),
  ]) {
    expect(() => parseResponse('apply', reply(result))).toThrow();
  }
  const invalid = JSON.parse(JSON.stringify(saved));
  invalid.draft.display.instances = ['unknown'].map(id=>component(id));
  expect(() => parseResponse('apply', reply(invalid))).toThrow();
});

test('import review validates complete candidates and structured scoped differences', () => {
  const draft=readResult().draft;
  const change={section:'host',kind:'change',scope:null,item_id:null,path:['host','padding'],before:0,after:7,
    label:{key:'review.fields.padding',params:{},fallback:'Padding'}};
  expect(parseResponse('review_import',reply({draft,changes:[change]})).changes.length).toBe(1);
  for(const result of [{draft,changes:{}},{draft,changes:[{...change,section:'future'}]},
    {draft,changes:[{...change,path:['settings','theme']}]},{draft,changes:[{...change,label:'raw'}]},
    {draft,changes:[{...change,scope:'main',item_id:'invalid id'}]},{draft,changes:[{...change,kind:'enable'}]}])
    expect(()=>parseResponse('review_import',reply(result))).toThrow();
});

test('failed processes, timeouts, truncation and structured errors remain distinct', () => {
  expect(processFailure(new Error('spawn ENOENT')).code).toBe(
    'backend_process',
  );
  expect(
    processFailure(new Error('Process timed out after 30000ms')).code,
  ).toBe('backend_timeout');
  const conflict = new BackendError(
    'configuration_conflict',
    'Reopen the editor',
  );
  expect(processFailure(conflict)).toBe(conflict);
  expect(() =>
    parseResponse('read', output('usage: unsupported ui command', 2)),
  ).toThrow('status 2');
  expect(() =>
    parseResponse('preview', { ...reply(sample('safe')), exitCode: 1 }),
  ).toThrow('status 1');
  expect(() =>
    parseResponse('preview', {
      ...reply(sample('safe')),
      isStdoutTruncated: true,
    }),
  ).toThrow('truncated');
  for (const code of [
    'not_installed',
    'ownership_mismatch',
    'configuration_conflict',
    'io_error',
    'unsupported_operation',
  ]) {
    try {
      parseResponse(
        'apply',
        output(
          JSON.stringify({
            protocol_version: PROTOCOL_VERSION,
            error: { code, message: code },
          }),
          2,
        ),
      );
      throw new Error('Expected a rejected response');
    } catch (error) {
      expect((error as BackendError).code).toBe(code);
    }
  }
});

test('unexpected envelopes and invalid drafts cannot enter the frontend', () => {
  for (const response of [
    { protocol_version: PROTOCOL_VERSION, result: sample('safe'), extra: 1 },
    { protocol_version: PROTOCOL_VERSION },
    { protocol_version: PROTOCOL_VERSION, error: { message: 'missing code' } },
  ]) {
    expect(() =>
      parseResponse('preview', output(JSON.stringify(response))),
    ).toThrow();
  }
  for (const value of [true, 2.5, 33]) {
    const read = JSON.parse(JSON.stringify(readResult()));
    read.draft.host.padding = value;
    expect(() => parseResponse('read', reply(read))).toThrow();
  }
});

test('preview transport refuses control sequences and malformed colors', () => {
  for (const span of [
    { text: '\u001b[31munsafe', bold: false, background: null, foreground: null },
    { text: 'safe', bold: true, background: null, foreground: { kind: 'rgb', value: '#xxx' } },
  ]) {
    expect(() =>
      parseResponse('preview', {
        exitCode: 0,
        stdout: JSON.stringify({
          protocol_version: PROTOCOL_VERSION,
          result: { sample: true, main: [[span]], subagents: [] },
        }),
        stderr: '',
      }),
    ).toThrow();
  }
  expect(
    JSON.parse(requestText('preview', { draft: '中文 spaces $`', width: 80 }))
      .payload.draft,
  ).toBe('中文 spaces $`');
});

test('the editor refuses incomplete choices, duplicate catalog entries and missing capabilities', () => {
  for (const mutate of [
    (value: any) => {
      value.catalog[1] = value.catalog[0];
    },
    (value: any) => {
      value.catalog[0].scope = 'foreign';
    },
    (value: any) => {
      value.catalog[0].excludes = ['unknown'];
    },
    (value: any) => {
      value.catalog[0].label = '\u001b[31munsafe';
    },
    (value: any) => {
      delete value.options.padding;
    },
    (value: any) => {
      value.options.palette.choices = ['unknown'];
    },
    (value: any) => {
      value.options['refresh-interval'].minimum = 0;
    },
    (value: any) => {
      value.capabilities = {};
    },
    (value: any) => {
      value.operations = ['read'];
    },
  ]) {
    const value = description();
    mutate(value);
    expect(() => parseResponse('describe', reply(value))).toThrow();
  }
  expect(parseResponse('describe', reply(description())).catalog.length).toBe(
    description().catalog.length,
  );
});


test('display v6 language is required and refuses arrays, unknown codes and old schemas', () => {
  const valid = readResult();
  expect(parseResponse('read', reply(valid)).draft.display.statusline_language).toBe('en');
  for (const language of [undefined, null, true, ['en'], {}, 'auto', 'zh']) {
    const value = JSON.parse(JSON.stringify(valid));
    if (language === undefined) delete value.draft.display.statusline_language;
    else value.draft.display.statusline_language = language;
    expect(() => parseResponse('read', reply(value))).toThrow();
  }
  const old = JSON.parse(JSON.stringify(valid));
  old.draft.display.schema_version = 5;
  expect(() => parseResponse('read', reply(old))).toThrow();
});
